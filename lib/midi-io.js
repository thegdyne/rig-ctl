'use strict';
// MIDI ports, send and listen: amidi on Linux (local, or over SSH with a host),
// tools/midi-io.py on macOS.
//
// A "device" here is anything with { id, portMatch, name? }, normally a device module.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const HELPER = path.join(__dirname, '..', 'tools', 'midi-io.py');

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

const pythonCommand = () =>
  process.env.RIG_PYTHON || path.join(os.homedir(), '.venvs/midi/bin/python');
const python = (args) => run(pythonCommand(), [HELPER, ...args]);

function useAmidi({ host, platform = process.platform }) {
  if (host || platform === 'linux') return true;
  if (platform === 'darwin') return false;
  throw new PortError(`no local MIDI support on ${platform}; use --host`);
}

// "IO  hw:1,0,0  MIDI Mix MIDI 1": the first column says which directions the port has.
const parseAmidi = (text, direction) =>
  text
    .split('\n')
    .map((line) => /^([I ][O ])\s+(\S+)\s+(.*?)\s*$/.exec(line))
    .filter((found) => found && found[1].includes(direction === 'in' ? 'I' : 'O'))
    .map(([, , id, name]) => ({ id, name }));

/**
 * Ports as { id, name, match }, for one direction: "out" (default) or "in".
 * match says whether the port belongs to options.device.
 */
function list(options = {}) {
  const { device, direction = 'out' } = options;
  let found;
  if (useAmidi(options)) {
    const text = options.host ? ssh(options.host, 'amidi -l') : run('amidi', ['-l']);
    found = parseAmidi(text, direction);
  } else {
    found = python([direction === 'in' ? 'inputs' : 'list'])
      .split('\n')
      .filter(Boolean)
      .map((name) => ({ id: name, name }));
  }
  return found.map((port) => ({ ...port, match: Boolean(device?.portMatch.test(port.name)) }));
}

function findPort(options) {
  const { device } = options;
  if (!device) throw new PortError('no port given, and no device to find one for');
  const name = device.name ?? device.id;
  const matches = list(options).filter((port) => port.match);
  if (matches.length === 1) return matches[0].id;
  const hint = `"rig ${device.id} ports"`;
  if (!matches.length) throw new PortError(`no ${name} port found; see ${hint}`);
  const ids = matches.map((port) => port.id).join(', ');
  throw new PortError(`more than one ${name} port (${ids}); choose one with --port`);
}

/** Sends bytes (one or more SysEx messages) as they are; returns the port used. */
function send(bytes, options = {}) {
  const amidi = useAmidi(options);
  const port = options.port ?? findPort({ ...options, direction: 'out' });
  if (options.host) {
    // amidi needs a real file, so copy the bytes to a temporary one on the host.
    const command =
      `f=$(mktemp) && cat >"$f" && amidi -p ${quote(port)} -s "$f"; ` +
      's=$?; rm -f "$f"; exit $s';
    ssh(options.host, command, bytes);
    return port;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-'));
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

/**
 * Starts printing what a port receives, as hex, until interrupted.
 * Returns { port, child }; the child writes to this process's stdout and stderr.
 */
function listen(options = {}) {
  const amidi = useAmidi(options);
  const port = options.port ?? findPort({ ...options, direction: 'in' });
  let command;
  let args;
  if (options.host) {
    // -tt: a terminal on the far side, so amidi stops when ssh does.
    command = 'ssh';
    args = ['-tt', '--', options.host, `amidi -p ${quote(port)} -d`];
  } else if (amidi) {
    command = 'amidi';
    args = ['-p', port, '-d'];
  } else {
    command = pythonCommand();
    args = [HELPER, 'listen', port];
  }
  return { port, child: spawn(command, args, { stdio: 'inherit' }) };
}

module.exports = { PortError, list, send, listen };
