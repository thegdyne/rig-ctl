'use strict';
// Launchpad Mini [MK3] MIDI, from Novation's Programmer's reference manual only
// (docs/vendor/README.md). "p.N" is the page number printed in that guide.

// p.6: every SysEx message, in either direction, starts with this.
const HEADER = [0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d];
const sysex = (...body) => Buffer.from([...HEADER, ...body, 0xf7]);

// p.7-8: Programmer / Live mode switch, command 0Eh. Live mode goes back to Session
// layout, or to Custom mode 2 (Keys) when not in DAW mode.
const enterProgrammer = () => sysex(0x0e, 0x01);
const exitProgrammer = () => sysex(0x0e, 0x00);

// p.14: LED lighting, command 03h.
const LED = 0x03;
const STATIC = 0; // 1 byte: palette entry
const FLASH = 1; // 2 bytes: colour B, colour A
const PULSE = 2; // 1 byte: palette entry
const RGB = 3; // 3 bytes: red, green, blue, 0-127
const DATA_LENGTH = [1, 2, 1, 3];
const MAX_SPECS = 81; // p.14: the whole surface

// p.10, Programmer mode layout. An LED index is row * 10 + column, row 1 at the bottom.
// Row 9 is the top buttons (91-98) and the logo (99); column 9 the side buttons.
const range = (from) => Array.from({ length: 8 }, (_, i) => from(i));
const TOP = range((i) => 91 + i); // left to right
const SIDE = range((i) => 89 - 10 * i); // top to bottom
const LOGO = 99;
const PADS = range((row) => range((col) => (row + 1) * 10 + col + 1)).flat();
const LEDS = [...PADS, ...TOP, ...SIDE, LOGO];
const VALID = new Set(LEDS);

const isByte = (value) => Number.isInteger(value) && value >= 0 && value <= 127;

/**
 * A colour is a palette entry 0-127 (p.11), { rgb: [r, g, b] } 0-127,
 * { pulse: entry }, or { flash: entry, alt: entry } (p.12: flashes between alt and flash).
 * Returns what is wrong with it, or null.
 */
function colourError(colour) {
  if (isByte(colour)) return null;
  const keys = colour && typeof colour === 'object' ? Object.keys(colour).sort().join() : '';
  if (keys === 'rgb' && Array.isArray(colour.rgb) && colour.rgb.length === 3) {
    if (colour.rgb.every(isByte)) return null;
  }
  if (keys === 'pulse' && isByte(colour.pulse)) return null;
  if (keys === 'alt,flash' && isByte(colour.flash) && isByte(colour.alt)) return null;
  return (
    `${JSON.stringify(colour)} is not a palette entry 0-127, {"rgb":[r,g,b]} (0-127), ` +
    '{"pulse":n} or {"flash":n,"alt":n}'
  );
}

// p.14: <lighting type> <LED index> <lighting data>.
function colourspec(index, colour) {
  if (!VALID.has(index)) throw new RangeError(`no LED ${index}`);
  const error = colourError(colour);
  if (error) throw new RangeError(`LED ${index}: ${error}`);
  if (typeof colour === 'number') return [STATIC, index, colour];
  if (colour.rgb) return [RGB, index, ...colour.rgb];
  if (colour.pulse !== undefined) return [PULSE, index, colour.pulse];
  return [FLASH, index, colour.flash, colour.alt];
}

/** One LED lighting message for [index, colour] pairs. */
function setLeds(pairs) {
  if (!pairs.length || pairs.length > MAX_SPECS) {
    throw new RangeError(`an LED message takes 1-${MAX_SPECS} LEDs, not ${pairs.length}`);
  }
  return sysex(LED, ...pairs.flatMap(([index, colour]) => colourspec(index, colour)));
}

/** Every LED off (p.11: palette entry 0 is blank, p.13). */
const clear = () => setLeds(LEDS.map((index) => [index, 0]));

/** Reads one LED lighting message back to [index, colour] pairs; throws if it is not one. */
function parseLeds(message) {
  const start = [...HEADER, LED];
  if (start.some((byte, i) => message[i] !== byte) || message.at(-1) !== 0xf7) {
    throw new RangeError('not a Launchpad Mini [MK3] LED lighting message');
  }
  const body = message.subarray(start.length, -1);
  const pairs = [];
  for (let at = 0; at < body.length; ) {
    const [type, index] = [body[at], body[at + 1]];
    const length = DATA_LENGTH[type];
    if (length === undefined) throw new RangeError(`unknown lighting type ${type}`);
    const data = [...body.subarray(at + 2, at + 2 + length)];
    if (data.length !== length || !data.every(isByte)) {
      throw new RangeError(`lighting data for LED ${index} is cut short or out of range`);
    }
    if (!VALID.has(index)) throw new RangeError(`no LED ${index}`);
    const colour = [
      () => data[0],
      () => ({ flash: data[0], alt: data[1] }),
      () => ({ pulse: data[0] }),
      () => ({ rgb: data }),
    ][type]();
    pairs.push([index, colour]);
    at += 2 + length;
  }
  if (!pairs.length || pairs.length > MAX_SPECS) {
    throw new RangeError(`${pairs.length} LEDs in one message; 1-${MAX_SPECS} allowed`);
  }
  return pairs;
}

/**
 * A pad or button message from the device in Programmer mode, as
 * { index, kind: "pad" | "top" | "side" | "logo", down, value }, or null for anything else.
 * p.10: pads send Note, buttons send Control Change, numbered as the LEDs. p.6: a release
 * is Note On with velocity 0. The guide gives no values for button CCs: 0 is taken as
 * release, anything else as press. The channel is not given either, so any is accepted.
 */
function decodeInput(message) {
  if (message.length !== 3) return null;
  const [status, index, value] = message;
  const type = status & 0xf0;
  if (!VALID.has(index)) return null;
  if (type === 0x90 || type === 0x80) {
    if (!PADS.includes(index)) return null;
    return { index, kind: 'pad', down: type === 0x90 && value > 0, value };
  }
  if (type !== 0xb0 || PADS.includes(index)) return null;
  const kind = TOP.includes(index) ? 'top' : SIDE.includes(index) ? 'side' : 'logo';
  return { index, kind, down: value > 0, value };
}

module.exports = {
  HEADER,
  PADS,
  TOP,
  SIDE,
  LOGO,
  LEDS,
  enterProgrammer,
  exitProgrammer,
  colourError,
  setLeds,
  clear,
  parseLeds,
  decodeInput,
};
