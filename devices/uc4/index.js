'use strict';
// Faderfox UC4 behind the device contract (lib/device.js). The dump format, the setup
// configs and from-map all live in vendor/uc4-sysex-editor; this file only adapts them.
//
// A layout is one setup config, or a list of them (one per setup).
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');
const midi = require('../../lib/midi-io.js');

const ROOT = path.join(__dirname, '..', '..');
const VENDOR = path.join(ROOT, 'vendor', 'uc4-sysex-editor');
const UC4 = require('../../vendor/uc4-sysex-editor/lib/uc4-sysex.js');
const CFG = require('../../vendor/uc4-sysex-editor/lib/uc4-config.js');

const UC4CTL = path.join(VENDOR, 'bin', 'uc4ctl');
const FACTORY = path.join(VENDOR, 'factory_default.syx');
const LAYOUTS = path.join(ROOT, 'layouts', 'uc4');
const MAP = path.join(ROOT, '..', 'time-looper', 'midi', 'midi-map.json');

const bytes = (input) => (Array.isArray(input) ? Buffer.concat(input) : input);
const check = (input) => UC4.checkDump(bytes(input)).errors;

function parse(layout) {
  const list = Array.isArray(layout) ? layout : [layout];
  if (!list.length) throw new CFG.ConfigError(['layout has no setups']);
  return CFG.parseConfigs(
    list.map((obj, i) => ({ obj, file: Array.isArray(layout) ? `layout ${i + 1}` : 'layout' })),
  );
}

/** The dump that results from applying the layout to base (default: factory). */
function apply(layout, base = fs.readFileSync(FACTORY)) {
  const dump = Buffer.from(bytes(base));
  CFG.applyConfigs(dump, parse(layout));
  return dump;
}

function validate(layout) {
  try {
    apply(layout);
    return [];
  } catch (error) {
    if (error instanceof CFG.ConfigError) return error.errors;
    throw error;
  }
}

/** Every setup in full. */
const decode = (input) =>
  Array.from({ length: UC4.SETUPS }, (_, i) => CFG.readSetup(bytes(input), i + 1, { full: true }));

// ---------- the CLI, with uc4ctl's behaviour ----------

/** Runs the vendored uc4ctl for commands that touch only the files they are given. */
function uc4ctl(args) {
  const result = spawnSync(process.execPath, [UC4CTL, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  // Its messages name itself; say what to type here instead.
  const ours = (text) =>
    text
      .replace(/\buc4ctl dump\b/g, 'rig uc4 decode')
      .replace(/\buc4ctl (?=build|diff|get|check|send|receive|from-map)/g, 'rig uc4 ');
  process.stdout.write(ours(result.stdout));
  process.stderr.write(ours(result.stderr));
  return result.status ?? 2;
}

function build(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { output: { type: 'string', short: 'o' }, base: { type: 'string' } },
  });
  const current = path.join(process.env.RIG_DUMPS || path.join(ROOT, 'dumps'), 'uc4/current.syx');
  const files = positionals.length
    ? positionals
    : fs
        .readdirSync(LAYOUTS)
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => path.join(LAYOUTS, name));
  // With no files uc4ctl would fall back to the setups in the submodule.
  if (!files.length) {
    console.error(`no setup files in ${LAYOUTS}`);
    return 2;
  }
  return uc4ctl([
    'build',
    '-o',
    values.output ?? path.join(ROOT, 'out', 'uc4.syx'),
    '--base',
    values.base ?? (fs.existsSync(current) ? current : FACTORY),
    ...files,
  ]);
}

function fromMap(args) {
  const text = { type: 'string' };
  const flag = { type: 'boolean' };
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      setup: text,
      channel: text,
      names: text,
      layout: text,
      'clear-cc': text,
      output: { type: 'string', short: 'o' },
      'include-tuning': flag,
      'clear-rest': flag,
      'dry-run': flag,
    },
  });
  const extra = positionals.length ? [] : [MAP];
  if (values.output === undefined && values.setup !== undefined) {
    let plugin;
    try {
      ({ plugin } = JSON.parse(fs.readFileSync(positionals[0] ?? MAP, 'utf8')));
    } catch {
      // uc4ctl reports an unreadable map.
    }
    const slug = String(plugin || 'map').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const name = `${values.setup.padStart(2, '0')}-${slug.replace(/^-|-$/g, '') || 'map'}.json`;
    extra.push('-o', path.join(LAYOUTS, name));
  }
  return uc4ctl(['from-map', ...args, ...extra]);
}

function send(args, { dumps }) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      port: { type: 'string' },
      host: { type: 'string' },
      local: { type: 'boolean' },
      yes: { type: 'boolean' },
    },
  });
  if (positionals.length !== 1) {
    console.error('usage: rig uc4 send <file.syx> [--port <port>] [--host <ssh host>] [--yes]');
    return 2;
  }
  const [file] = positionals;
  const dump = fs.readFileSync(file);
  const errors = check(dump);
  if (errors.length) {
    console.error(`${file} is not a valid UC4 dump:\n  ${errors.slice(0, 10).join('\n  ')}`);
    return 2;
  }

  const current = path.join(dumps, 'uc4', 'current.syx');
  if (!values.yes) {
    const known = fs.existsSync(current);
    const lines = CFG.diffDumps(fs.readFileSync(known ? current : FACTORY), dump);
    console.log(`diff ${known ? current : FACTORY} -> ${file}:`);
    for (const line of lines) console.log(`  ${line}`);
    console.log(`${lines.length || 'no'} difference${lines.length === 1 ? '' : 's'}`);
    if (!known) console.log('note: no current.syx, so this is against factory, not the UC4');
    console.log(`not sent. After approval: rig uc4 send ${file} --yes`);
    return 1;
  }

  const host = values.local ? undefined : values.host;
  console.log(`sending ${file} (${dump.length} bytes, about 32 s)`);
  const port = midi.send(dump, { device: module.exports, port: values.port, host });
  fs.mkdirSync(path.dirname(current), { recursive: true });
  fs.writeFileSync(current, dump);
  console.log(`sent to ${port}${host ? ` on ${host}` : ''}`);
  return 0;
}

module.exports = {
  id: 'uc4',
  name: 'Faderfox UC4',
  portMatch: /faderfox uc4/i,
  dumpLength: UC4.DUMP_LENGTH,
  validate,
  build: (layout, base) => [apply(layout, base)],
  decode,
  diff: (a, b) => CFG.diffDumps(bytes(a), bytes(b)),
  check,
  commands: {
    build,
    decode: (args) => uc4ctl(['dump', ...args]),
    diff: (args) => uc4ctl(['diff', ...args]),
    check: (args) => uc4ctl(['check', ...args]),
    get: (args) => uc4ctl(['get', ...args]),
    'from-map': fromMap,
    send,
  },
};
