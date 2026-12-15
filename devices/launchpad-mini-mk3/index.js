'use strict';
// Novation Launchpad Mini [MK3] behind the device contract (lib/device.js).
//
// Live Programmer-mode layouts use pages and LED command 03h; custom mode
// layouts use a "custom" object and SysEx prefix F0 00 20 29 02 0D 20 00.
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const midi = require('../../lib/midi-io.js');
const protocol = require('./lib/protocol.js');
const layouts = require('./lib/layout.js');
const customMode = require('./lib/custom-mode.js');
const { createLive } = require('./lib/live.js');

const VIRTUAL = 'rig launchpad';
const CUSTOM_PREFIX = [0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x20, 0x00];

function isCustomLayout(layout) {
  return Boolean(layout && typeof layout === 'object' && layout.custom);
}

function isCustomMessage(message) {
  if (!Buffer.isBuffer(message) && !Array.isArray(message)) return false;
  if (message.length < CUSTOM_PREFIX.length + 2 || message[message.length - 1] !== 0xf7) {
    return false;
  }
  for (let i = 0; i < CUSTOM_PREFIX.length; i += 1) {
    if (message[i] !== CUSTOM_PREFIX[i]) return false;
  }
  return true;
}

/** The F0 ... F7 messages in file bytes or a list of messages; errors for the rest. */
function split(input) {
  const bytes = Array.isArray(input) ? Buffer.concat(input) : input;
  const messages = [];
  let start = 0;
  while (start < bytes.length) {
    const end = bytes.indexOf(0xf7, start);
    if (end === -1) break;
    messages.push(bytes.subarray(start, end + 1));
    start = end + 1;
  }
  return { messages, rest: bytes.length - start };
}

function check(input) {
  const { messages, rest } = split(input);
  const errors = [];
  if (!messages.length) errors.push('no SysEx message');
  if (rest) errors.push(`${rest} bytes after the last message`);
  messages.forEach((message, i) => {
    if (isCustomMessage(message)) {
      try {
        customMode.parseCustomMode(message);
      } catch (error) {
        errors.push(`message ${i + 1}: ${error.message}`);
      }
      return;
    }
    try {
      protocol.parseLeds(message);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      errors.push(`message ${i + 1}: ${error.message}`);
    }
  });
  return errors;
}

function pairs(input) {
  const errors = check(input);
  if (errors.length) throw new Error(errors.join('; '));
  return split(input).messages.map(protocol.parseLeds);
}

function validate(layout) {
  if (isCustomLayout(layout)) return customMode.validateCustomLayout(layout);
  return layouts.validate(layout);
}

function decode(input) {
  const { messages } = split(input);
  if (messages.length && messages.every(isCustomMessage)) {
    const errors = check(input);
    if (errors.length) throw new Error(errors.join('; '));
    return customMode.parseCustomMode(messages[0]);
  }
  return layouts.fromColours(pairs(input));
}

function build(layout) {
  if (isCustomLayout(layout)) {
    const errors = customMode.validateCustomLayout(layout);
    if (errors.length) throw new Error(errors.join('\n'));
    return customMode.buildCustomMode(layout);
  }
  const errors = layouts.validate(layout);
  if (errors.length) throw new Error(errors.join('\n'));
  return layout.pages.map((page) => protocol.setLeds(layouts.colours(page)));
}

const describe = (colour) => {
  if (typeof colour === 'number') return `colour ${colour}`;
  if (colour.rgb) return `rgb ${colour.rgb.join(' ')}`;
  if (colour.pulse !== undefined) return `pulse ${colour.pulse}`;
  return `flash ${colour.flash} alt ${colour.alt}`;
};

const ledName = (index) => {
  if (protocol.TOP.includes(index)) return `top ${protocol.TOP.indexOf(index) + 1}`;
  if (protocol.SIDE.includes(index)) return `side ${protocol.SIDE.indexOf(index) + 1}`;
  return index === protocol.LOGO ? 'logo' : `pad ${index}`;
};

/** Colour differences; an LED a message does not mention counts as off. */
function diff(a, b) {
  const [msgsA, msgsB] = [split(a).messages, split(b).messages];
  if (msgsA.some(isCustomMessage) || msgsB.some(isCustomMessage)) {
    const [decA, decB] = [decode(a), decode(b)];
    const lines = [];
    if (decA.custom.slot !== decB.custom.slot) {
      lines.push(`slot: ${decA.custom.slot} -> ${decB.custom.slot}`);
    }
    if (decA.custom.name !== decB.custom.name) {
      lines.push(`name: "${decA.custom.name}" -> "${decB.custom.name}"`);
    }
    const lenA = decA.custom.raw ? decA.custom.raw.length : 0;
    const lenB = decB.custom.raw ? decB.custom.raw.length : 0;
    if (lenA !== lenB && !lines.length) {
      lines.push(`payload length: ${lenA} -> ${lenB}`);
    }
    return lines;
  }
  const [before, after] = [pairs(a), pairs(b)];
  const lines = [];
  for (let p = 0; p < Math.max(before.length, after.length); p++) {
    if (!before[p] || !after[p]) {
      lines.push(`page ${p + 1}: ${before[p] ? 'removed' : 'added'}`);
      continue;
    }
    const [was, now] = [new Map(before[p]), new Map(after[p])];
    for (const index of protocol.LEDS) {
      const [x, y] = [describe(was.get(index) ?? 0), describe(now.get(index) ?? 0)];
      if (x !== y) lines.push(`page ${p + 1} ${ledName(index)}: ${x} -> ${y}`);
    }
  }
  return lines;
}

/** rig launchpad-mini-mk3 live <layout>: runs until Ctrl-C. */
async function live(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { host: { type: 'string' }, verbose: { type: 'boolean', short: 'v' } },
  });
  if (values.host) {
    console.error('live runs on the machine the Launchpad is plugged into; --host is not supported');
    return 2;
  }
  if (positionals.length !== 1) {
    console.error('usage: rig launchpad-mini-mk3 live <layout.json> [--verbose]');
    return 2;
  }
  const [file] = positionals;
  let layout;
  try {
    layout = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`${file}: ${error.message}`);
    return 2;
  }
  const errors = layouts.validate(layout);
  if (errors.length) {
    console.error(errors.map((e) => `${file}: ${e}`).join('\n'));
    return 2;
  }

  let stream;
  const driver = createLive(layout, {
    device: (bytes) => stream.send('device', bytes),
    out: (bytes) => {
      stream.send('virtual', bytes);
      if (values.verbose) console.log(`out ${bytes.toString('hex')}`);
    },
    onPage: (index, page) => console.log(`page ${index + 1}${page.name ? ` (${page.name})` : ''}`),
  });
  stream = midi.stream({
    device: module.exports,
    virtual: VIRTUAL,
    onMessage: (bytes) => driver.handle(bytes),
  });
  await stream.ready;
  // Registered before anything changes on the device, so it is always put back.
  driver.atExit.forEach((bytes) => stream.atExit(bytes));

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    driver.stop();
    stream.close();
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  signals.forEach((signal) => process.on(signal, stop));
  try {
    console.log(`${path.basename(file)} live on ${stream.ports.in}`);
    console.log(`MIDI out: virtual port "${VIRTUAL}". Ctrl-C to stop.`);
    driver.start();
    await stream.closed;
  } finally {
    signals.forEach((signal) => process.off(signal, stop));
    stream.close();
  }
  if (!stopping) {
    console.error('the MIDI helper stopped');
    return 2;
  }
  console.log('stopped; Launchpad back in Live mode');
  return 0;
}

module.exports = {
  id: 'launchpad-mini-mk3',
  name: 'Launchpad Mini [MK3]',
  // The MIDI interface, not the DAW one (p.6). ALSA may cut the name short.
  portMatch: /LPMiniMK3 MI/i,
  validate,
  build,
  decode,
  diff,
  check,
  live: createLive,
  commands: { live },
  protocol,
};
