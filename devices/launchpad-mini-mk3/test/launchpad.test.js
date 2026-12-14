'use strict';
// Protocol bytes against the guide's examples, the live driver against a fake device, and
// "rig ... live" end to end with a script standing in for tools/midi-io.py.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const device = require('..');
const { createLive } = require('../lib/live.js');

const { protocol } = device;
const ROOT = path.join(__dirname, '..', '..', '..');
const LAYOUT = path.join(ROOT, 'layouts', 'launchpad-mini-mk3', 'test.json');
const layout = () => JSON.parse(fs.readFileSync(LAYOUT, 'utf8'));
const hex = (bytes) => bytes.toString('hex').replace(/..(?!$)/g, '$& ');
const bytes = (text) => Buffer.from(text.replaceAll(' ', ''), 'hex');

test('mode switch and LED messages match the guide', () => {
  assert.equal(hex(protocol.enterProgrammer()), 'f0 00 20 29 02 0d 0e 01 f7');
  assert.equal(hex(protocol.exitProgrammer()), 'f0 00 20 29 02 0d 0e 00 f7');
  // p.14: static yellow, flashing green, pulsing turquoise.
  const example = [[11, 13], [12, { flash: 21, alt: 23 }], [13, { pulse: 37 }]];
  const message = protocol.setLeds(example);
  assert.equal(hex(message), 'f0 00 20 29 02 0d 03 00 0b 0d 01 0c 15 17 02 0d 25 f7');
  assert.deepEqual(protocol.parseLeds(message), example);
  assert.equal(hex(protocol.setLeds([[99, { rgb: [127, 0, 64] }]]).subarray(7, -1)), '03 63 7f 00 40');
  assert.throws(() => protocol.setLeds([[10, 5]]), /no LED 10/);
  assert.throws(() => protocol.setLeds([[11, { rgb: [128, 0, 0] }]]), /not a palette entry/);
});

test('clear turns off all 81 LEDs', () => {
  const pairs = protocol.parseLeds(protocol.clear());
  assert.equal(pairs.length, 81);
  assert.ok(pairs.every(([, colour]) => colour === 0));
});

test('input: pads are notes, buttons are CCs', () => {
  const read = (text) => protocol.decodeInput(bytes(text));
  assert.deepEqual(read('90 0b 7f'), { index: 11, kind: 'pad', down: true, value: 127 });
  assert.equal(read('90 0b 00').down, false); // p.6: Note On, velocity 0
  assert.equal(read('80 0b 40').down, false);
  assert.deepEqual(read('b0 5b 7f'), { index: 91, kind: 'top', down: true, value: 127 });
  assert.equal(read('b0 59 00').kind, 'side');
  assert.equal(read('a0 0b 40'), null); // aftertouch
  assert.equal(read('b0 0b 7f'), null); // a pad number as a CC
  assert.equal(read('f0 00 20 f7'), null);
});

test('validate names the page, control and field', () => {
  const bad = {
    pages: [
      {
        pads: {
          11: { colour: 128, action: { note: 36, channel: 17 } },
          19: { colour: 1 },
        },
        top: [{ colour: 1, action: { page: 'absent' } }],
        side: [{ colour: 1, action: { cc: 1, note: 2, channel: 1 } }],
      },
    ],
  };
  const errors = device.validate(bad).join('\n');
  for (const expected of [
    /page 1 pad 11: colour: 128/,
    /page 1 pad 11: action: channel: must be 1-16/,
    /page 1: pad 19: no such pad/,
    /page 1 top 1: action: page: no page "absent"/,
    /page 1 side 1: action: needs exactly one/,
  ]) {
    assert.match(errors, expected);
  }
});

test('test layout: page 2 sends notes 36-99 on channel 10', () => {
  assert.deepEqual(device.validate(layout()), []);
  const pads = Object.values(layout().pages[1].pads);
  assert.deepEqual(pads.map((p) => p.action.note).sort((a, b) => a - b), Array.from({ length: 64 }, (_, i) => 36 + i));
  assert.ok(pads.every((p) => p.action.channel === 10));
});

test('diff names the LEDs that change', () => {
  const after = layout();
  after.pages[1].pads[11].colour = 5;
  assert.deepEqual(device.diff(device.build(layout()), device.build(after)), [
    'page 2 pad 11: colour 45 -> colour 5',
  ]);
});

function fake(input = layout()) {
  const log = { device: [], out: [] };
  const live = createLive(input, {
    device: (message) => log.device.push(message),
    out: (message) => log.out.push(hex(message)),
  });
  const press = (text) => live.handle(bytes(text));
  return { live, log, press };
}

test('live: enters Programmer mode, switches pages, sends notes', () => {
  const { live, log, press } = fake();
  live.start();
  assert.deepEqual(log.device.map(hex).slice(0, 1), ['f0 00 20 29 02 0d 0e 01 f7']);
  press('90 0b 7f'); // page 1 pads have no action
  press('90 0b 00');
  assert.deepEqual(log.out, []);
  press('b0 5c 7f'); // top 2
  press('b0 5c 00');
  assert.equal(live.page, 1);
  assert.equal(log.device.length, 3);
  press('90 0b 7f');
  press('90 0b 00');
  press('90 58 7f');
  press('90 58 00');
  assert.deepEqual(log.out, ['99 24 7f', '89 24 00', '99 63 7f', '89 63 00']);
});

test('live: a note held across a page switch, or at exit, is released', () => {
  const { live, log, press } = fake();
  live.start();
  press('b0 5c 7f');
  press('90 0b 7f');
  press('b0 5b 7f'); // back to page 1 while holding
  press('90 0b 00');
  assert.deepEqual(log.out, ['99 24 7f', '89 24 00']);
  press('b0 59 7f'); // page 1 side 1: CC
  press('b0 59 7f'); // already held: nothing more
  live.stop();
  assert.deepEqual(log.out.slice(2), ['b9 14 7f', 'b9 14 00']);
  assert.deepEqual(live.atExit, [protocol.clear(), protocol.exitProgrammer()]);
});

// Speaks midi-io.py's list, inputs and stream. Presses top 2 then pad 11, and records
// what it is told to send.
const HELPER = `#!${process.execPath}
const fs = require('node:fs');
const [, , , command] = process.argv;
if (command === 'inputs') console.log('Launchpad Mini MK3 LPMiniMK3 DAW Out\\nLaunchpad Mini MK3 LPMiniMK3 MIDI Out');
if (command === 'list') console.log('Launchpad Mini MK3 LPMiniMK3 DAW In\\nLaunchpad Mini MK3 LPMiniMK3 MIDI In');
if (command === 'stream') {
  const log = (line) => fs.appendFileSync(process.env.FAKE_LOG, line + '\\n');
  const emit = (object) => console.log(JSON.stringify(object));
  log(process.argv.slice(4).join(' | '));
  emit({ ready: true });
  const atExit = [];
  let pressed = false;
  require('node:readline').createInterface({ input: process.stdin })
    .on('line', (line) => {
      const { to, data, at_exit } = JSON.parse(line);
      if (at_exit) return atExit.push(data);
      log(to + ' ' + data);
      if (!pressed && to === 'device' && data.startsWith('f0002029020d03')) {
        pressed = true;
        for (const press of ['b05c7f', 'b05c00', '900b7f']) emit({ from: 'device', data: press });
      }
    })
    .on('close', () => atExit.forEach((data) => log('exit ' + data)));
}
`;

test('rig live: runs until Ctrl-C, then releases notes and returns to Live mode', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-live-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const helper = path.join(dir, 'python');
  fs.writeFileSync(helper, HELPER, { mode: 0o755 });
  const logFile = path.join(dir, 'log');
  const read = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '');

  const child = spawn(
    process.execPath,
    [path.join(ROOT, 'bin', 'rig'), 'launchpad-mini-mk3', 'live', LAYOUT],
    { env: { ...process.env, RIG_PYTHON: helper, FAKE_LOG: logFile } },
  );
  t.after(() => child.kill('SIGKILL'));
  let output = '';
  child.stdout.on('data', (text) => (output += text));
  child.stderr.on('data', (text) => (output += text));
  const exited = new Promise((resolve) => child.on('close', resolve));

  const deadline = Date.now() + 10000;
  while (!read().includes('virtual 99247f')) {
    assert.ok(Date.now() < deadline, `no note sent: ${output}\n${read()}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  child.kill('SIGINT');
  assert.equal(await exited, 0, output);

  const lines = read().trim().split('\n');
  assert.equal(
    lines[0],
    'Launchpad Mini MK3 LPMiniMK3 MIDI Out | Launchpad Mini MK3 LPMiniMK3 MIDI In | rig launchpad',
  );
  assert.equal(lines[1], 'device f0002029020d0e01f7');
  assert.deepEqual(lines.slice(-3), [
    'virtual 892400',
    `exit ${protocol.clear().toString('hex')}`,
    'exit f0002029020d0e00f7',
  ]);
  assert.match(output, /page 2 \(notes\)[\s\S]*back in Live mode/);
});
