'use strict';
// MIDI ports, send, receive and listen: amidi on Linux (local, or over SSH with a host),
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
 * Collects SysEx messages from hex text (amidi -d, midi-io.py). Feed it chunks as they
 * arrive; onMessage(Buffer) is called for each complete F0 ... F7.
 */
function sysexCollector(onMessage) {
  let message = null;
  let carry = '';
  return (chunk) => {
    let text = carry + chunk;
    // Hold back only half a byte. amidi prints no newline after F7, so a complete
    // last byte must be used at once.
    const [tail] = /[0-9a-f]*$/i.exec(text.slice(-64));
    carry = tail.length % 2 ? tail.slice(-1) : '';
    if (carry) text = text.slice(0, -1);
    for (const [token] of text.matchAll(/[0-9a-f]{2}/gi)) {
      const byte = parseInt(token, 16);
      if (byte >= 0xf8) continue; // real-time bytes may arrive inside a message
      if (byte === 0xf0) message = [byte];
      else if (!message) continue;
      else {
        message.push(byte);
        if (byte === 0xf7) onMessage(Buffer.from(message));
        if (byte & 0x80) message = null;
      }
    }
  };
}

/** Waits for the first SysEx message of the given length on an input port. */
function waitForDump(length, port, options) {
  const { host, timeoutSec, onReady = () => {}, onOther = () => {} } = options;
  const amidi = useAmidi(options);
  let command = 'amidi';
  let args = ['-p', port, '-d'];
  if (host) {
    command = 'ssh';
    args = ['-tt', '--', host, `amidi -p ${quote(port)} -d`];
  } else if (!amidi) {
    command = pythonCommand();
    args = [HELPER, 'receive', port];
  }

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'pipe' });
    let stderr = '';
    let others = 0;
    let done = false;
    const finish = (error, bytes) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill('SIGTERM');
      child.stdout.destroy();
      child.stderr.destroy();
      if (error) reject(new PortError(error));
      else resolve(bytes);
    };
    const timer = setTimeout(() => {
      const seen = others ? `${others} other SysEx message(s) seen` : 'no complete SysEx seen';
      finish(`no ${length}-byte dump within ${timeoutSec}s (${seen})`);
    }, timeoutSec * 1000);
    const feed = sysexCollector((message) => {
      if (done) return;
      if (message.length === length) finish(null, message);
      else {
        others += 1;
        onOther(message);
      }
    });
    child.stdout.setEncoding('utf8').on('data', feed);
    child.stderr.setEncoding('utf8').on('data', (text) => {
      stderr += text;
      // The Python helper says when its port is open.
      if (!host && !amidi && /^ready$/m.test(text)) onReady();
    });
    child.on('spawn', () => {
      if (host || amidi) onReady();
    });
    child.on('error', (error) => finish(`cannot run ${command}: ${error.message}`));
    child.on('close', (status) =>
      finish(`${command} stopped before a full dump arrived (exit ${status}): ${stderr.trim()}`),
    );
  });
}

const stamp = (date) => {
  const two = (n) => String(n).padStart(2, '0');
  const day = [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-');
  return `${day}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
};

/**
 * Waits for one dump of device.dumpLength bytes (started on the device), checks it, and
 * saves it to options.file plus a dated copy beside it. A dump that fails the check is
 * kept in options.rejectDir and nothing else is written.
 * Returns { bytes, file, dated, previous }; previous is what file held before, or null.
 */
async function receive(options) {
  const { device, file, rejectDir, timeoutSec = 120 } = options;
  if (!device?.dumpLength) throw new PortError(`${device?.id} has no dump to receive`);
  const port = options.port ?? findPort({ ...options, direction: 'in' });
  const bytes = await waitForDump(device.dumpLength, port, { ...options, timeoutSec });
  const time = stamp(new Date());

  const errors = device.check(bytes);
  if (errors.length) {
    const rejected = path.join(rejectDir, `receive-rejected-${device.id}-${time}.syx`);
    fs.mkdirSync(rejectDir, { recursive: true });
    fs.writeFileSync(rejected, bytes);
    throw new PortError(
      `received dump failed check (kept as ${rejected}, not saved):\n  ${errors.join('\n  ')}`,
    );
  }

  const previous = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const dated = path.join(path.dirname(file), `${device.id}-${time}.syx`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(dated, bytes);
  fs.writeFileSync(file, bytes);
  return { bytes, file, dated, previous };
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

/**
 * A long-running two-way connection, for live drivers: tools/midi-io.py stream, on macOS
 * and Linux alike (amidi cannot make a virtual port). Opens the device's input and output
 * and a virtual output named options.virtual.
 *
 * Returns { ports, ready, closed, send(to, bytes), atExit(bytes), close() }. to is
 * "device" or "virtual". The helper itself sends the atExit messages to the device when
 * its input ends, so they go out even if this process dies.
 */
function stream(options) {
  const { device, virtual, onMessage } = options;
  const find = (command, direction) => {
    const names = python([command]).split('\n').filter((name) => device.portMatch.test(name));
    if (names.length === 1) return names[0];
    const found = names.length ? `more than one (${names.join(', ')})` : 'none';
    throw new PortError(`need one ${device.name ?? device.id} ${direction} port, found ${found}`);
  };
  const ports = { in: find('inputs', 'input'), out: find('list', 'output') };

  // Its own process group, so that a terminal's Ctrl-C reaches only this process, which
  // then ends the helper in order.
  const child = spawn(pythonCommand(), [HELPER, 'stream', ports.in, ports.out, virtual], {
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
  });
  let stderr = '';
  let pending = '';
  let isReady;
  let failed;
  const ready = new Promise((resolve, reject) => {
    isReady = resolve;
    failed = (reason) => reject(new PortError(reason));
  });
  const closed = new Promise((resolve) => {
    child.on('error', (error) => {
      failed(`cannot run ${pythonCommand()}: ${error.message}`);
      resolve();
    });
    child.on('close', (status) => {
      failed(`MIDI helper failed: ${stderr.trim() || `exit status ${status}`}`);
      if (status && stderr) process.stderr.write(stderr);
      resolve();
    });
  });
  child.stderr.setEncoding('utf8').on('data', (text) => {
    stderr += text;
  });
  child.stdin.on('error', () => {}); // the helper has gone; "close" reports it
  child.stdout.setEncoding('utf8').on('data', (text) => {
    const lines = (pending + text).split('\n');
    pending = lines.pop();
    for (const line of lines.filter(Boolean)) {
      const message = JSON.parse(line);
      if (message.ready) isReady();
      else if (message.data) onMessage(Buffer.from(message.data, 'hex'));
    }
  });

  const write = (object) => {
    if (child.stdin.writable) child.stdin.write(`${JSON.stringify(object)}\n`);
  };
  return {
    ports,
    ready,
    closed,
    send: (to, bytes) => write({ to, data: bytes.toString('hex') }),
    atExit: (bytes) => write({ to: 'device', data: bytes.toString('hex'), at_exit: true }),
    close: () => child.stdin.end(),
  };
}

module.exports = { PortError, list, findPort, send, receive, listen, stream, sysexCollector };
