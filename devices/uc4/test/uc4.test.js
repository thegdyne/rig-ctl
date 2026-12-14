'use strict';
// rig uc4, with shell scripts standing in for amidi and ssh. No hardware.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const midi = require('../../../lib/midi-io.js');
const device = require('..');

const ROOT = path.join(__dirname, '..', '..', '..');
const RIG = path.join(ROOT, 'bin', 'rig');
const VENDOR = path.join(ROOT, 'vendor', 'uc4-sysex-editor');
const HARDWARE = path.join(__dirname, 'fixtures', 'hardware-2026-12-12.syx');
const SENT = path.join(__dirname, 'fixtures', 'uc4-2026-12-12-174739.syx');

function setup(t, dumpFile = HARDWARE) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-uc4-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const at = (name) => path.join(dir, name);
  const fake = (name, body) => fs.writeFileSync(at(name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  // Like amidi -d: no newline after the last F7. exec so that SIGTERM stops it.
  const hex = [...fs.readFileSync(dumpFile)].map((b) => b.toString(16).padStart(2, '0'));
  fs.writeFileSync(at('dump.hex'), `F0 7E F7\n${hex.join(' ').toUpperCase()}`);
  fake(
    'amidi',
    `case "$*" in
  -l) echo "IO  hw:2,0,0  Faderfox UC4 MIDI 1" ;;
  *-s*) cp "$4" "${at('sent')}" ;;
  *-d) cat "${at('dump.hex')}"; exec sleep 30 ;;
esac`,
  );
  fake('ssh', 'for last; do :; done\nexec sh -c "$last"');
  const env = {
    ...process.env,
    PATH: `${dir}${path.delimiter}${process.env.PATH}`,
    RIG_DUMPS: at('dumps'),
    RIG_OUT: at('out'),
  };
  return {
    at,
    current: at('dumps/uc4/current.syx'),
    rig: (...args) =>
      spawnSync(process.execPath, [RIG, 'uc4', ...args], { env, encoding: 'utf8', timeout: 20000 }),
  };
}

test('layout: build applies to the base and names every bad field', () => {
  const base = fs.readFileSync(HARDWARE);
  const layout = { setup: 5, groups: { 1: { encoders: { 3: { cc: 30 } } } } };
  assert.deepEqual(device.diff(base, device.build(layout, base)), ['S5 G1 enc 3: cc 10 -> 30']);
  assert.match(device.validate({ setup: 5, groups: { 1: { encoders: { 3: { cc: 200 } } } } })[0],
    /setup 5 group 1 enc 3 cc: 200 is out of range/);
});

test('the copied setups build onto the copied current.syx without changing it', (t) => {
  const { rig, at } = setup(t);
  fs.mkdirSync(at('dumps/uc4'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'devices/uc4/test/fixtures/uc4-2026-12-12-174739.syx'), at('dumps/uc4/current.syx'));
  const result = rig('build', '-o', at('built.syx'));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /apply: .*layouts\/uc4\/16-bitwig\.json/);
  assert.match(result.stdout, /apply: .*layouts\/uc4\/17-time-looper\.json/);
});

test('cli: decode, get, check and diff behave as uc4ctl', (t) => {
  const { rig } = setup(t);
  const factory = path.join(VENDOR, 'factory_default.syx');
  assert.equal(JSON.parse(rig('decode', HARDWARE, '--setup', '1').stdout).setup, 1);
  assert.equal(rig('get', HARDWARE, 'S1', 'G1', 'push', '1', 'cc').stdout, '91\n');
  assert.match(rig('check', HARDWARE).stdout, /^OK: .*430 banks/);
  const diff = rig('diff', factory, HARDWARE);
  assert.equal(diff.status, 1);
  assert.match(diff.stdout, /32 differences\n$/);
  assert.equal(rig('diff', HARDWARE, HARDWARE).stdout, 'no differences\n');
});

test('cli: from-map writes a setup file', (t) => {
  const { rig, at } = setup(t);
  const map = path.join(VENDOR, 'test/fixtures/time-looper-midi-map.json');
  const layout = path.join(ROOT, 'layouts/uc4/from-map/time-looper.json');
  const result = rig('from-map', map, '--setup', '17', '--channel', '16', '--include-tuning',
    '--layout', layout, '--clear-rest', '-o', at('17.json'));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(fs.readFileSync(at('17.json'), 'utf8')).setup, 17);
});

test('cli send: shows the diff and sends nothing without --yes', (t) => {
  const { rig, at, current } = setup(t);
  const dry = rig('send', SENT, '--host', 'synth');
  assert.equal(dry.status, 1, dry.stderr);
  assert.match(dry.stdout, /not sent/);
  assert.ok(!fs.existsSync(at('sent')));

  const real = rig('send', SENT, '--host', 'synth', '--yes');
  assert.equal(real.status, 0, real.stderr);
  assert.deepEqual(fs.readFileSync(at('sent')), fs.readFileSync(SENT));
  assert.deepEqual(fs.readFileSync(current), fs.readFileSync(SENT));
});

test('cli receive: saves current.syx and a dated copy, ignoring other SysEx', (t) => {
  const { rig, at, current } = setup(t);
  const result = rig('receive', '--host', 'synth', '--timeout', '10');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /ignored a 3-byte SysEx/);
  assert.deepEqual(fs.readFileSync(current), fs.readFileSync(HARDWARE));
  const dated = fs.readdirSync(at('dumps/uc4')).filter((f) => /^uc4-[\d-]+\.syx$/.test(f));
  assert.equal(dated.length, 1);
  assert.match(rig('receive', '--host', 'synth', '--timeout', '10').stdout, /no differences vs/);
});

test('cli receive: a corrupt dump is set aside, not saved', (t) => {
  const bad = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-uc4-bad-'));
  t.after(() => fs.rmSync(bad, { recursive: true }));
  const dump = Buffer.from(fs.readFileSync(HARDWARE));
  dump[200] ^= 1;
  fs.writeFileSync(path.join(bad, 'bad.syx'), dump);
  const { rig, at, current } = setup(t, path.join(bad, 'bad.syx'));
  const result = rig('receive', '--host', 'synth', '--timeout', '10');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /failed check/);
  assert.ok(!fs.existsSync(current));
  assert.equal(fs.readdirSync(at('out')).length, 1);
});

test('collector: bytes split across chunks, real-time bytes, no trailing newline', () => {
  const got = [];
  const feed = midi.sysexCollector((message) => got.push([...message]));
  for (const chunk of ['F0 0', '1 F8 02 F', '7\nf0 03 f7']) feed(chunk);
  assert.deepEqual(got, [[0xf0, 1, 2, 0xf7], [0xf0, 3, 0xf7]]);
});
