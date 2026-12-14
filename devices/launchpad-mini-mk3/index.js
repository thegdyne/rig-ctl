'use strict';
// Novation Launchpad Mini [MK3] behind the device contract (lib/device.js).
//
// The device stores nothing that this module writes: build() gives one LED lighting
// message per page of a live layout, and "rig launchpad-mini-mk3 live" plays it.
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const midi = require('../../lib/midi-io.js');
const protocol = require('./lib/protocol.js');
const layouts = require('./lib/layout.js');
const { createLive } = require('./lib/live.js');

const VIRTUAL = 'rig launchpad';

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

const decode = (input) => layouts.fromColours(pairs(input));

function build(layout) {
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
  validate: layouts.validate,
  build,
  decode,
  diff,
  check,
  live: createLive,
  commands: { live },
  protocol,
};
