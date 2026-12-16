'use strict';
// No hardware: ssh, amidi and the Python sender are replaced by shell scripts.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sysex = require('../lib/midimix-sysex.js');
const midi = require('../../../lib/midi-io.js');
const device = require('..');

// The shared MIDI code, bound to this device.
const asMidimix = ({ match, ...port }) => ({ ...port, isMidimix: match });
const ports = {
  list: (options) => midi.list({ ...options, device }).map(asMidimix),
  send: (bytes, options) => midi.send(bytes, { ...options, device }),
};

const BASE = path.join(__dirname, 'fixtures', 'base.midimix');
const RIG = path.join(__dirname, '..', '..', '..', 'bin', 'rig');
const AMIDI_LIST = `Dir Device    Name
IO  hw:0,0,0  Other MIDI 1
I   hw:1,0,0  MIDI Mix input only
 O  hw:2,0,0  MIDI Mix MIDI 1`;

let dir;
let saved;
const at = (name) => path.join(dir, name);
const log = () => fs.readFileSync(at('log'), 'utf8').trim().split('\n');
const sent = () => fs.readFileSync(at('sent'));

function fake(name, body) {
  fs.writeFileSync(at(name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

// Logs the call; "-l" lists ports, "-s file" keeps a copy of what was sent.
const fakeAmidi = `echo "amidi $1 $2 $3" >>"$FAKE/log"
if [ "$1" = -l ]; then cat "$FAKE/ports"; else cp "$4" "$FAKE/sent"; fi`;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'midimixctl-test-'));
  saved = { ...process.env };
  process.env.FAKE = dir;
  process.env.PATH = `${dir}${path.delimiter}${process.env.PATH}`;
  process.env.RIG_PYTHON = at('python');
  process.env.RIG_DUMPS = at('dumps');
  fs.writeFileSync(at('ports'), `${AMIDI_LIST}\n`);
  fake('amidi', fakeAmidi);
  // Runs the remote command in a local shell, as sshd would.
  fake('ssh', 'echo "ssh $1 $2" >>"$FAKE/log"\nexec sh -c "$3"');
  fake(
    'python',
    `echo "python $2 $3" >>"$FAKE/log"
if [ "$2" = list ]; then printf 'IAC Bus 1\\nMIDI Mix\\n'; else cp "$4" "$FAKE/sent"; fi`,
  );
});

afterEach(() => {
  // Restore in place: assigning a new object to process.env stops later PATH changes
  // from reaching command lookup on Linux.
  for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
  Object.assign(process.env, saved);
  fs.rmSync(dir, { recursive: true });
});

const message = () => sysex.toDevice(fs.readFileSync(BASE));

test('linux: lists writable amidi ports and marks MIDI Mix', () => {
  assert.deepEqual(ports.list({ platform: 'linux' }), [
    { id: 'hw:0,0,0', name: 'Other MIDI 1', isMidimix: false },
    { id: 'hw:2,0,0', name: 'MIDI Mix MIDI 1', isMidimix: true },
  ]);
});

test('linux: finds the port and sends with amidi', () => {
  assert.equal(ports.send(message(), { platform: 'linux' }), 'hw:2,0,0');
  assert.deepEqual(sent(), message());
  assert.equal(log().at(-1), 'amidi -p hw:2,0,0 -s');
});

test('host: lists and sends over ssh, from any platform', () => {
  assert.equal(ports.send(message(), { host: 'synth', platform: 'darwin' }), 'hw:2,0,0');
  assert.deepEqual(sent(), message());
  assert.deepEqual(log(), ['ssh -- synth', 'amidi -l  ', 'ssh -- synth', 'amidi -p hw:2,0,0 -s']);
});

test('host: an amidi failure is reported', () => {
  fake('amidi', 'echo "cannot open port" >&2; exit 1');
  assert.throws(() => ports.send(message(), { host: 'synth', port: 'hw:9' }), {
    message: 'ssh failed: cannot open port',
  });
});

test('macos: lists and sends with the Python sender', () => {
  assert.equal(ports.send(message(), { platform: 'darwin' }), 'MIDI Mix');
  assert.deepEqual(sent(), message());
  assert.deepEqual(log(), ['python list ', 'python send MIDI Mix']);
});

test('no port, or more than one, sends nothing', () => {
  fs.writeFileSync(at('ports'), 'Dir Device    Name\n');
  assert.throws(() => ports.send(message(), { platform: 'linux' }), /no MIDI Mix port/);
  fs.writeFileSync(at('ports'), 'IO  hw:1,0,0  MIDI Mix\nIO  hw:2,0,0  MIDI Mix\n');
  assert.throws(() => ports.send(message(), { platform: 'linux' }), /more than one/);
  assert.ok(!fs.existsSync(at('sent')));
});

test('cli: send forces command 0x64, ports marks MIDI Mix', () => {
  const cli = (...args) => spawnSync(process.execPath, [RIG, 'midimix', ...args], { encoding: 'utf8' });

  const result = cli('send', BASE, '--host', 'synth', '--yes');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(sent()[4], 0x64);
  assert.deepEqual(sent(), message());

  const listed = cli('ports', '--host', 'synth');
  assert.equal(listed.stdout, '  hw:0,0,0  Other MIDI 1\n* hw:2,0,0  MIDI Mix MIDI 1\n');
});
