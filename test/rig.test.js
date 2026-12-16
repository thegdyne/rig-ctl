'use strict';
// bin/rig and listening, with shell scripts standing in for amidi and ssh. No hardware.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RIG = path.join(__dirname, '..', 'bin', 'rig');
const BASE = path.join(__dirname, '..', 'devices/midimix/test/fixtures/base.midimix');

function setup(t, amidi) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const fake = (name, body) =>
    fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  fake('amidi', amidi);
  // Runs the remote command (the last argument) in a local shell.
  fake('ssh', 'for last; do :; done\nexec sh -c "$last"');
  const env = {
    ...process.env,
    PATH: `${dir}${path.delimiter}${process.env.PATH}`,
    RIG_DUMPS: path.join(dir, 'dumps'),
  };
  return {
    dir,
    current: path.join(dir, 'dumps', 'midimix', 'current.syx'),
    rig: (...args) => spawnSync(process.execPath, [RIG, ...args], { env, encoding: 'utf8' }),
  };
}

const listing = (line) => `if [ "$1" = -l ]; then echo "${line}"; fi`;

test('devices: says whether each is connected', (t) => {
  const there = setup(t, listing('IO  hw:1,0,0  MIDI Mix'));
  assert.equal(there.rig('devices', '--host', 'synth').stdout, 'launchpad-mini-mk3  not connected\nmidimix  connected on synth\nuc4  not connected\n');
  const gone = setup(t, listing('IO  hw:1,0,0  Other'));
  assert.equal(gone.rig('devices', '--host', 'synth').stdout, 'launchpad-mini-mk3  not connected\nmidimix  not connected\nuc4  not connected\n');
  const broken = setup(t, 'echo "no sound card" >&2; exit 1');
  assert.match(broken.rig('devices', '--host', 'synth').stdout, /^launchpad-mini-mk3  unknown \(.*no sound.*\nmidimix  unknown \(.*\nuc4  unknown/);
});

test('send: gates on --yes, records the bytes as sent, and only after a successful send', (t) => {
  const failing = setup(t, 'if [ "$1" = -l ]; then echo "IO  hw:1,0,0  MIDI Mix"; else exit 1; fi');
  assert.equal(failing.rig('midimix', 'send', BASE, '--host', 'synth', '--yes').status, 2);
  assert.ok(!fs.existsSync(failing.current));

  const working = setup(t, listing('IO  hw:1,0,0  MIDI Mix'));
  const dry = working.rig('midimix', 'send', BASE, '--host', 'synth');
  assert.equal(dry.status, 1, dry.stderr);
  assert.match(dry.stdout, /no current\.syx to diff against/);
  assert.match(dry.stdout, /not sent/);
  assert.ok(!fs.existsSync(working.current));

  const result = working.rig('midimix', 'send', BASE, '--host', 'synth', '--yes');
  assert.equal(result.status, 0, result.stderr);
  const expected = fs.readFileSync(BASE);
  expected[4] = 0x64;
  assert.deepEqual(fs.readFileSync(working.current), expected);

  const again = working.rig('midimix', 'send', BASE, '--host', 'synth');
  assert.equal(again.status, 1, again.stderr);
  assert.match(again.stdout, /no differences/);
  assert.match(again.stdout, /not sent/);
});

test('listen: prints what the input port receives', (t) => {
  const { rig } = setup(
    t,
    `if [ "$1" = -l ]; then
  printf ' O  hw:1,0,0  MIDI Mix out\\nI   hw:2,0,0  MIDI Mix in\\n'
else echo "$2: B0 10 7F"; fi`,
  );
  const result = rig('midimix', 'listen', '--host', 'synth');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'hw:2,0,0: B0 10 7F\n');
});

test('unknown device or command exits 2', (t) => {
  const { rig } = setup(t, 'exit 0');
  assert.match(rig('nothing', 'check', BASE).stderr, /unknown device "nothing"/);
  assert.equal(rig('nothing', 'check', BASE).status, 2);
  assert.equal(rig('midimix', 'receive').status, 2);
});

test('build, decode, check, diff: round-trip and exit codes', (t) => {
  const { rig } = setup(t, 'exit 0');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));

  const decoded = rig('midimix', 'decode', BASE);
  assert.equal(decoded.status, 0, decoded.stderr);
  const layoutPath = path.join(dir, 'layout.json');
  fs.writeFileSync(layoutPath, decoded.stdout);

  const syxPath = path.join(dir, 'out.syx');
  const built = rig('midimix', 'build', layoutPath, '-o', syxPath);
  assert.equal(built.status, 0, built.stderr);
  assert.equal(rig('midimix', 'check', syxPath).status, 0);
  assert.equal(rig('midimix', 'diff', BASE, syxPath).status, 0);

  // Overwriting the input layout is refused
  assert.equal(rig('midimix', 'build', layoutPath, '-o', layoutPath).status, 2);

  // Corrupt file fails check with exit 1
  const badPath = path.join(dir, 'bad.syx');
  fs.writeFileSync(badPath, Buffer.from([0x00, 0x01]));
  assert.equal(rig('midimix', 'check', badPath).status, 1);

  // Modified layout diffs with exit 1
  const layout = JSON.parse(decoded.stdout);
  layout.strips['1'].fader.cc = (layout.strips['1'].fader.cc + 1) % 128;
  const modJson = path.join(dir, 'mod.json');
  const modSyx = path.join(dir, 'mod.syx');
  fs.writeFileSync(modJson, JSON.stringify(layout));
  assert.equal(rig('midimix', 'build', modJson, '-o', modSyx).status, 0);
  assert.equal(rig('midimix', 'diff', syxPath, modSyx).status, 1);
});

test('send: launchpad-mini-mk3 gates on --yes and tracks per-slot dumps', (t) => {
  const { dir, rig } = setup(t, listing('IO  hw:1,0,0  Launchpad Mini MK3 LPMiniMK3 MI'));
  const userA = path.join(__dirname, '..', 'devices/launchpad-mini-mk3/test/fixtures/custom-04-user.syx');
  const userB = path.join(__dirname, '..', 'devices/launchpad-mini-mk3/test/fixtures/custom-05-note.syx');
  const slotDump = path.join(dir, 'dumps/launchpad-mini-mk3/current-drums.syx');

  const dry = rig('launchpad-mini-mk3', 'send', userA, '--host', 'synth');
  assert.equal(dry.status, 1, dry.stderr);
  assert.match(dry.stdout, /no current-drums\.syx to diff against/);
  assert.match(dry.stdout, /not sent/);
  assert.ok(!fs.existsSync(slotDump));

  const sent = rig('launchpad-mini-mk3', 'send', userA, '--host', 'synth', '--yes');
  assert.equal(sent.status, 0, sent.stderr);
  assert.deepEqual(fs.readFileSync(slotDump), fs.readFileSync(userA));

  const diffDry = rig('launchpad-mini-mk3', 'send', userB, '--host', 'synth');
  assert.equal(diffDry.status, 1, diffDry.stderr);
  assert.match(diffDry.stdout, /pad 81: note 64 -> 65/);
  assert.match(diffDry.stdout, /not sent/);
});
