'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sysex = require('../lib/midimix-sysex.js');

const fixture = (name) => path.join(__dirname, 'fixtures', `${name}.midimix`);
const read = (name) => fs.readFileSync(fixture(name));
const base = () => sysex.decode(read('base'));
const FIXTURES = ['base', 'a-k1-ch2', 'b-m1-type', 'c-r1-num'];

// 1. Round trip
for (const name of FIXTURES) {
  test(`round trip: ${name}`, () => {
    assert.deepEqual(sysex.encode(sysex.decode(read(name)), sysex.CMD_FILE), read(name));
  });
}

test('decode: base matches the values in the format doc', () => {
  const layout = base();
  for (let s = 1; s <= 8; s++) {
    const cc = (number) => ({ channel: 1, cc: number });
    const button = (number) => ({ channel: 1, type: 'cc', number });
    assert.deepEqual(layout.strips[s], {
      k1: cc(15 + s),
      k2: cc(23 + s),
      k3: cc(31 + s),
      fader: cc(63 + s),
      mute: button(39 + s),
      rec: button(55 + s),
      solo: button(47 + s),
    });
  }
  assert.deepEqual(layout.master, { channel: 1, cc: 72 });
});

// 2. One edit at a time, cumulative
test('one edit: each change to base gives the next fixture exactly', () => {
  const layout = base();
  const encode = () => sysex.encode(layout, sysex.CMD_FILE);
  layout.strips[1].k1.channel = 2;
  assert.deepEqual(encode(), read('a-k1-ch2'));
  layout.strips[1].mute.type = 'note';
  assert.deepEqual(encode(), read('b-m1-type'));
  layout.strips[1].rec.number = 100;
  assert.deepEqual(encode(), read('c-r1-num'));
});

// 3. Addressing
test('addressing: every field of every control has its own byte in 7-144', () => {
  const original = sysex.encode(base());
  const seen = new Map();
  for (const { strip, name, label, fields } of sysex.CONTROLS) {
    for (const field of fields) {
      const layout = base();
      const value = strip === null ? layout.master : layout.strips[strip][name];
      if (field === 'type') value.type = 'note';
      else value[field] = field === 'channel' ? 16 : 127;

      const bytes = sysex.encode(layout);
      const changed = [...bytes.keys()].filter((i) => bytes[i] !== original[i]);
      assert.equal(changed.length, 1, `${label} ${field}`);
      assert.ok(changed[0] >= 7 && changed[0] <= 144, `${label} ${field}`);
      assert.ok(!seen.has(changed[0]), `${label} ${field} shares a byte with ${seen.get(changed[0])}`);
      seen.set(changed[0], `${label} ${field}`);
    }
  }
  assert.equal(seen.size, 138);
});

// 4. Validation, by config rule number in the spec
function rejects(mutate, expected) {
  const layout = base();
  mutate(layout);
  assert.deepEqual(sysex.validate(layout), [expected]);
  assert.throws(() => sysex.encode(layout), { message: expected });
}

test('rule 1: all strips, all controls and master must be present', () => {
  rejects((l) => delete l.strips[8], 'S8: missing');
  rejects((l) => delete l.strips[3].solo, 'S3 solo: missing');
  rejects((l) => delete l.master, 'master: missing');
  rejects((l) => delete l.strips[2].mute.type, 'S2 mute: type is missing');
});

test('rule 2: channel, cc, number and type are range checked, not clamped', () => {
  rejects((l) => (l.strips[1].k1.channel = 0), 'S1 k1: channel must be an integer 1-16, got 0');
  rejects((l) => (l.master.channel = 17), 'master: channel must be an integer 1-16, got 17');
  rejects((l) => (l.strips[4].fader.cc = 128), 'S4 fader: cc must be an integer 0-127, got 128');
  rejects((l) => (l.strips[5].rec.number = -1), 'S5 rec: number must be an integer 0-127, got -1');
  rejects((l) => (l.strips[6].k2.cc = 1.5), 'S6 k2: cc must be an integer 0-127, got 1.5');
  rejects((l) => (l.strips[7].mute.type = 'nt'), 'S7 mute: type must be "note" or "cc", got "nt"');
});

test('rule 3: k1-k3 are the knob rows top to bottom, solo is the third button block', () => {
  const layout = base();
  layout.strips[2].k1.cc = 101;
  layout.strips[2].k3.cc = 103;
  layout.strips[2].solo.number = 104;
  const bytes = sysex.encode(layout);
  assert.equal(bytes[14], 101);
  assert.equal(bytes[18], 103);
  assert.equal(bytes[126], 104);
});

test('rule 4: unknown keys are named', () => {
  rejects((l) => (l.name = 'x'), 'layout: unknown key "name"');
  rejects((l) => (l.strips[9] = {}), 'strips: unknown key "9"');
  rejects((l) => (l.strips[1].k4 = {}), 'S1: unknown key "k4"');
  rejects((l) => (l.strips[1].k1.number = 1), 'S1 k1: unknown key "number"');
});

test('rule 5: no shorthand or ranges', () => {
  rejects((l) => (l.strips[1].k1.cc = '16-23'), 'S1 k1: cc must be an integer 0-127, got "16-23"');
  rejects((l) => (l.strips[1].fader = 7), 'S1 fader: must be an object');
});

test('rule 6: label is optional metadata and is not sent', () => {
  assert.deepEqual(sysex.encode({ ...base(), label: 'Bitwig' }), sysex.encode(base()));
  rejects((l) => (l.label = 1), 'layout: label must be a string');
});

// Command byte
test('command: 0x64 by default, 0x67 for files, only byte 4 differs', () => {
  const device = sysex.encode(base());
  const file = sysex.encode(base(), sysex.CMD_FILE);
  assert.equal(device[4], 0x64);
  assert.deepEqual(file, read('base'));
  assert.deepEqual([...device.keys()].filter((i) => device[i] !== file[i]), [4]);
});

test('command: check, decode and diff accept both, diff ignores it', () => {
  const file = read('c-r1-num');
  const device = sysex.toDevice(file);
  assert.equal(file[4], 0x67, 'toDevice must not change its input');
  assert.equal(device[4], 0x64);
  assert.deepEqual(sysex.check(device), []);
  assert.deepEqual(sysex.check(file), []);
  assert.deepEqual(sysex.decode(device), sysex.decode(file));
  assert.deepEqual(sysex.diff(file, device), []);
  assert.deepEqual(sysex.diff(sysex.toDevice(read('base')), file), sysex.diff(read('base'), file));
});

// Message checks and diff
test('check: rejects bad length, header, terminator and data values', () => {
  const broken = (offset, byte) => {
    const bytes = read('base');
    bytes[offset] = byte;
    return sysex.check(bytes);
  };
  assert.deepEqual(sysex.check(read('base').subarray(0, 145)), ['length is 145, expected 146']);
  assert.deepEqual(broken(3, 0x32), ['header byte 3 is 32, expected 31']);
  assert.deepEqual(broken(4, 0x65), ['header byte 4 is 65, expected 64 or 67']);
  assert.deepEqual(broken(145, 0), ['last byte is 00, expected F7']);
  assert.deepEqual(broken(7, 16), ['S1 k1: channel byte at offset 7 is 10, out of range']);
  assert.deepEqual(broken(74, 2), ['S1 mute: type byte at offset 74 is 02, out of range']);
  assert.deepEqual(broken(72, 0x80), ['master: cc byte at offset 72 is 80, out of range']);
});

test('diff: names every changed control', () => {
  assert.deepEqual(sysex.diff(read('base'), read('base')), []);
  assert.deepEqual(sysex.diff(read('base'), read('c-r1-num')), [
    'S1 k1: ch 1 cc 16 -> ch 2 cc 16',
    'S1 mute: cc 40 -> note 40',
    'S1 rec: cc 56 -> cc 100',
  ]);
});

// CLI
const cli = (cwd, ...args) =>
  spawnSync(process.execPath, [path.join(__dirname, '../../../bin/rig'), 'midimix', ...args], {
    cwd,
    encoding: 'utf8',
  });

test('cli: decode, build, check and diff', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'midimixctl-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));

  const decoded = cli(dir, 'decode', fixture('c-r1-num'));
  assert.equal(decoded.status, 0, decoded.stderr);
  fs.writeFileSync(path.join(dir, 'mine.json'), decoded.stdout);

  const built = cli(dir, 'build', 'mine.json');
  assert.equal(built.status, 0, built.stderr);
  const syx = fs.readFileSync(path.join(dir, 'out', 'mine.syx'));
  assert.deepEqual(syx, sysex.toDevice(read('c-r1-num')));
  assert.equal(cli(dir, 'check', 'out/mine.syx').status, 0);

  assert.equal(cli(dir, 'build', 'mine.json', '--file').status, 0);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'out', 'mine.midimix')), read('c-r1-num'));
  assert.equal(cli(dir, 'build', '--file', 'mine.json', '-o', 'other.midimix').status, 0);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'other.midimix')), read('c-r1-num'));
  assert.equal(cli(dir, 'diff', 'out/mine.syx', 'out/mine.midimix').status, 0);

  assert.equal(cli(dir, 'diff', 'out/mine.syx', fixture('c-r1-num')).status, 0);
  const different = cli(dir, 'diff', fixture('b-m1-type'), 'out/mine.syx');
  assert.equal(different.status, 1);
  assert.equal(different.stdout, 'S1 rec: cc 56 -> cc 100\n');
});

test('cli: failures write nothing and exit non-zero', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'midimixctl-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const layout = base();
  layout.strips[3].mute.number = 200;
  fs.writeFileSync(path.join(dir, 'bad.json'), JSON.stringify(layout));
  fs.writeFileSync(path.join(dir, 'short.syx'), read('base').subarray(0, 10));

  const built = cli(dir, 'build', 'bad.json', '-o', 'bad.syx');
  assert.equal(built.status, 2);
  assert.match(built.stderr, /bad\.json: S3 mute: number must be/);
  assert.ok(!fs.existsSync(path.join(dir, 'bad.syx')));

  assert.equal(cli(dir, 'check', 'short.syx').status, 1);
  assert.equal(cli(dir, 'diff', 'short.syx', fixture('base')).status, 2);
  assert.equal(cli(dir, 'decode', 'absent.syx').status, 2);
  assert.equal(cli(dir, 'send', 'short.syx').status, 2);
  assert.equal(cli(dir, 'build', 'bad.json', '--fil').status, 2);
});
