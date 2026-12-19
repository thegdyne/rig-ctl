'use strict';
// rig patch, with shell scripts standing in for amidi and ssh. No hardware.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const devices = require('../lib/device.js');
const patches = require('../lib/patch.js');

const ROOT = path.join(__dirname, '..');
const RIG = path.join(ROOT, 'bin', 'rig');
const HARDWARE = path.join(ROOT, 'devices/uc4/test/fixtures/hardware-2026-12-12.syx');
const MIDIMIX = path.join(ROOT, 'devices/midimix/test/fixtures/base.midimix');
const MIX_PORT = 'IO  hw:1,0,0  MIDI Mix';
const UC4_PORT = 'IO  hw:2,0,0  Faderfox UC4 MIDI 1';

function setup(t, ports = [MIX_PORT, UC4_PORT]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-patch-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const at = (name) => path.join(dir, name);
  const fake = (name, body) => fs.writeFileSync(at(name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const write = (name, data) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), data);
  };
  // What the UC4 sends when asked for a dump.
  const onUc4 = (bytes) =>
    write('dump.hex', [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' '));
  onUc4(fs.readFileSync(HARDWARE));
  fake(
    'amidi',
    `case "$*" in
  -l) printf '${ports.map((port) => `${port}\\n`).join('')}' ;;
  *-s*) cp "$4" "${dir}/sent-$2" ;;
  *-d) cat "${at('dump.hex')}"; exec sleep 30 ;;
esac`,
  );
  fake('ssh', 'for last; do :; done\nexec sh -c "$last"');

  const mix = devices.load('midimix').decode(fs.readFileSync(MIDIMIX));
  write('mix.json', JSON.stringify(mix));
  write('uc4.json', JSON.stringify({ setup: 5, groups: { 1: { encoders: { 3: { cc: 30 } } } } }));
  const patch = { name: 'Both', layouts: { midimix: at('mix.json'), uc4: at('uc4.json') }, note: 'Pick setup 5.' };
  write('patches/both.json', JSON.stringify(patch));
  const env = {
    ...process.env,
    PATH: `${dir}${path.delimiter}${process.env.PATH}`,
    RIG_DUMPS: at('dumps'),
    RIG_OUT: at('out'),
    RIG_PATCHES: at('patches'),
  };
  const run = (args, input) =>
    spawnSync(process.execPath, [RIG, 'patch', ...args], { env, input, encoding: 'utf8', timeout: 20000 });
  return {
    at,
    write,
    onUc4,
    rig: (...args) => run(args, ''),
    load: (input, ...args) => run(['load', 'both', '--host', 'synth', '--yes', ...args], input),
    sent: (port) => (fs.existsSync(at(`sent-${port}`)) ? fs.readFileSync(at(`sent-${port}`)) : null),
  };
}

const MIX = 'hw:1,0,0';
const UC4 = 'hw:2,0,0';

test('the patches in the repo load', () => {
  const found = patches.names();
  assert.ok(found.includes('forehead-looper') && found.includes('logic-drums'));
  for (const name of found) assert.ok(patches.load(name).items.length);
});

test('list and diff; load without --yes sends nothing', (t) => {
  const { rig, write, sent } = setup(t);
  assert.equal(rig('list').stdout, 'both  Both (midimix, uc4)\n');
  write('dumps/uc4/current.syx', fs.readFileSync(HARDWARE));
  const diff = rig('diff', 'both');
  assert.equal(diff.status, 1, diff.stderr);
  assert.match(diff.stdout, /midimix: .*\n {2}nothing in dumps/);
  assert.match(diff.stdout, /S5 G1 enc 3: cc 10 -> 30\n {2}1 difference\n/);

  const dry = rig('load', 'both');
  assert.equal(dry.status, 1, dry.stderr);
  assert.match(dry.stdout, /not sent/);
  assert.equal(sent(MIX), null);
  assert.equal(sent(UC4), null);
});

test('load: sends both, builds the UC4 on a fresh dump, then has nothing to do', (t) => {
  const { at, load, onUc4, write, sent, rig } = setup(t);
  // The device has an edit in setup 7 that dumps/ does not know about.
  const uc4 = devices.load('uc4');
  const hardware = fs.readFileSync(HARDWARE);
  const [edited] = uc4.build({ setup: 7, groups: { 1: { encoders: { 1: { cc: 99 } } } } }, hardware);
  write('dumps/uc4/current.syx', hardware);
  onUc4(edited);

  const result = load('\n');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /receive mode/);
  assert.match(result.stdout, /Pick setup 5\.\n$/);
  assert.ok(sent(MIX));
  assert.deepEqual(uc4.diff(edited, sent(UC4)), ['S5 G1 enc 3: cc 10 -> 30']);
  assert.deepEqual(fs.readFileSync(at('dumps/uc4/current.syx')), sent(UC4));

  assert.equal(rig('diff', 'both').status, 0);
  fs.rmSync(at(`sent-${MIX}`));
  fs.rmSync(at(`sent-${UC4}`));
  const again = load('');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /midimix: already matches.*\nuc4: already matches/);
  assert.equal(sent(MIX), null);

  // --force resends to the MIDI Mix, and rereads the UC4 and finds it right.
  onUc4(fs.readFileSync(at('dumps/uc4/current.syx')));
  const forced = load('', '--force');
  assert.equal(forced.status, 0, forced.stderr);
  assert.ok(sent(MIX));
  assert.equal(sent(UC4), null);
});

test('load: no answer at the prompt sends nothing to the UC4', (t) => {
  const { load, sent } = setup(t);
  const result = load('');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /not sent/);
  assert.equal(sent(UC4), null);
});

test('load: a device that is not connected is skipped, the rest still sent', (t) => {
  const { load, sent } = setup(t, [MIX_PORT]);
  const result = load('');
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /uc4: not connected on synth, skipped/);
  assert.ok(sent(MIX));
});

test('plan: refuses to change a setup the layout does not name', () => {
  const uc4 = devices.load('uc4');
  const layout = { setup: 5, groups: { 1: { encoders: { 3: { cc: 30 } } } } };
  const stray = { setup: 6, groups: { 1: { encoders: { 3: { cc: 31 } } } } };
  const device = { ...uc4, build: (_, base) => uc4.build([layout, stray], base) };
  const held = fs.readFileSync(HARDWARE);
  assert.throws(() => patches.plan({ device, file: 'x.json', layout }, held), /S6 G1 enc 3/);
  assert.equal(patches.plan({ device: uc4, file: 'x.json', layout }, held).lines.length, 1);
});

test('a bad patch is refused before anything is sent', (t) => {
  const { rig, write, load, sent } = setup(t);
  assert.match(rig('diff', 'absent').stderr, /unknown patch "absent"/);
  write('patches/empty.json', '{"name":"Empty","layouts":{}}');
  assert.match(rig('diff', 'empty').stderr, /at least one device/);
  write('uc4.json', '{"setup":5,"groups":{"1":{"encoders":{"3":{"cc":200}}}}}');
  const result = load('\n');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /200 is out of range/);
  assert.equal(sent(MIX), null);
});
