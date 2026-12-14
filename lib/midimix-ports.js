'use strict';
// MIDI output: amidi on Linux (local, or over SSH with a host), tools/midi-send.py on macOS.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SENDER = path.join(__dirname, '..', 'tools', 'midi-send.py');
const MIDIMIX = /midi ?mix/i;

class PortError extends Error {}

function run(command, args, input) {
  const result = spawnSync(command, args, { input, encoding: 'utf8' });
  if (result.error) throw new PortError(`cannot run ${command}: ${result.error.message}`);
  if (result.status !== 0) {
    const reason = result.stderr.trim() || `exit status ${result.status ?? result.signal}`;
    throw new PortError(`${command} failed: ${reason}`);
  }
  return result.stdout;
}

const quote = (text) => `'${text.replaceAll("'", `'\\''`)}'`;
const ssh = (host, command, input) => run('ssh', ['--', host, command], input);

function python(args) {
  const command = process.env.MIDIMIX_PYTHON || path.join(os.homedir(), '.venvs/midi/bin/python');
  return run(command, [SENDER, ...args]);
}

function useAmidi({ host, platform = process.platform }) {
  if (host || platform === 'linux') return true;
  if (platform === 'darwin') return false;
  throw new PortError(`no local MIDI support on ${platform}; use --host`);
}

// "IO  hw:1,0,0  MIDI Mix MIDI 1": keep the ports that can be written to.
const parseAmidi = (text) =>
  text
    .split('\n')
    .map((line) => /^[I ]?O\s+(\S+)\s+(.*?)\s*$/.exec(line))
    .filter(Boolean)
    .map(([, id, name]) => ({ id, name }));

/** Output ports as { id, name, isMidimix }. */
function list(options = {}) {
  let found;
  if (useAmidi(options)) {
    const text = options.host ? ssh(options.host, 'amidi -l') : run('amidi', ['-l']);
    found = parseAmidi(text);
  } else {
    found = python(['list'])
      .split('\n')
      .filter(Boolean)
      .map((name) => ({ id: name, name }));
  }
  return found.map((port) => ({ ...port, isMidimix: MIDIMIX.test(port.name) }));
}

function findPort(options) {
  const matches = list(options).filter((port) => port.isMidimix);
  if (matches.length === 1) return matches[0].id;
  if (!matches.length) throw new PortError('no MIDI Mix port found; see "midimixctl ports"');
  const ids = matches.map((port) => port.id).join(', ');
  throw new PortError(`more than one MIDI Mix port (${ids}); choose one with --port`);
}

/** Sends a message as it is; returns the port used. */
function send(bytes, options = {}) {
  const amidi = useAmidi(options);
  const port = options.port ?? findPort(options);
  if (options.host) {
    // amidi needs a real file, so copy the bytes to a temporary one on the host.
    const command =
      `f=$(mktemp) && cat >"$f" && amidi -p ${quote(port)} -s "$f"; ` +
      's=$?; rm -f "$f"; exit $s';
    ssh(options.host, command, bytes);
    return port;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'midimixctl-'));
  try {
    const file = path.join(dir, 'message.syx');
    fs.writeFileSync(file, bytes);
    if (amidi) run('amidi', ['-p', port, '-s', file]);
    else python(['send', port, file]);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
  return port;
}

module.exports = { PortError, list, send };
