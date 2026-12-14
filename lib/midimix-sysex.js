'use strict';
// MIDImix preset SysEx: see docs/FORMAT-midimix-sysex.md.

const LENGTH = 146;
const CMD_WRITE = 0x64; // write to device: what MIDImix Editor sends
const CMD_FILE = 0x67; // saved .midimix file
const COMMAND_OFFSET = 4;
const HEADER = [0xf0, 0x47, 0x00, 0x31, CMD_WRITE, 0x01, 0x0a]; // byte 4 may also be CMD_FILE
const END = 0xf7;
const TYPES = ['note', 'cc']; // index is the byte written
const STRIPS = ['1', '2', '3', '4', '5', '6', '7', '8'];
const STRIP_CONTROLS = ['k1', 'k2', 'k3', 'fader', 'mute', 'rec', 'solo'];
const CONTINUOUS_FIELDS = ['channel', 'cc'];
const BUTTON_FIELDS = ['channel', 'type', 'number'];
const BUTTONS = ['mute', 'rec', 'solo'];

function offsetOf(strip, name) {
  const i = strip - 1;
  switch (name) {
    case 'k1':
    case 'k2':
    case 'k3':
      return 7 + (i * 3 + Number(name[1]) - 1) * 2;
    case 'fader':
      return 55 + i * 2;
    case 'mute':
      return 73 + i * 3;
    case 'rec':
      return 97 + i * 3;
    case 'solo':
      return 121 + i * 3;
  }
}

// Every control in the preset, in the order decode and diff report them.
const CONTROLS = [
  ...STRIPS.flatMap((strip) =>
    STRIP_CONTROLS.map((name) => ({
      strip,
      name,
      label: `S${strip} ${name}`,
      offset: offsetOf(Number(strip), name),
      fields: BUTTONS.includes(name) ? BUTTON_FIELDS : CONTINUOUS_FIELDS,
    })),
  ),
  { strip: null, name: 'master', label: 'master', offset: 71, fields: CONTINUOUS_FIELDS },
];

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIntIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

function checkKeys(object, allowed, where, errors) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) errors.push(`${where}: unknown key "${key}"`);
  }
}

function checkControl(value, control, errors) {
  const { label, fields } = control;
  if (value === undefined) return errors.push(`${label}: missing`);
  if (!isObject(value)) return errors.push(`${label}: must be an object`);
  checkKeys(value, fields, label, errors);
  for (const field of fields) {
    const v = value[field];
    const got = `got ${JSON.stringify(v)}`;
    if (v === undefined) errors.push(`${label}: ${field} is missing`);
    else if (field === 'type') {
      if (!TYPES.includes(v)) errors.push(`${label}: type must be "note" or "cc", ${got}`);
    } else {
      const [min, max] = field === 'channel' ? [1, 16] : [0, 127];
      if (!isIntIn(v, min, max)) {
        errors.push(`${label}: ${field} must be an integer ${min}-${max}, ${got}`);
      }
    }
  }
}

/** Returns a list of problems with a layout; empty means it can be built. */
function validate(layout) {
  if (!isObject(layout)) return ['layout: must be an object'];
  const errors = [];
  checkKeys(layout, ['label', 'strips', 'master'], 'layout', errors);
  if (layout.label !== undefined && typeof layout.label !== 'string') {
    errors.push('layout: label must be a string');
  }

  const strips = layout.strips;
  if (!isObject(strips)) {
    errors.push('layout: strips must be an object with keys "1" to "8"');
  } else {
    checkKeys(strips, STRIPS, 'strips', errors);
    for (const strip of STRIPS) {
      if (strips[strip] === undefined) errors.push(`S${strip}: missing`);
      else if (!isObject(strips[strip])) errors.push(`S${strip}: must be an object`);
      else checkKeys(strips[strip], STRIP_CONTROLS, `S${strip}`, errors);
    }
  }

  for (const control of CONTROLS) {
    if (control.strip === null) {
      checkControl(layout.master, control, errors);
    } else if (isObject(strips) && isObject(strips[control.strip])) {
      checkControl(strips[control.strip][control.name], control, errors);
    }
  }
  return errors;
}

/** Layout object to a 146-byte message. Throws if the layout is invalid. */
function encode(layout, command = CMD_WRITE) {
  const errors = validate(layout);
  if (errors.length) throw new Error(errors.join('\n'));

  const bytes = Buffer.alloc(LENGTH);
  bytes.set(HEADER);
  bytes[COMMAND_OFFSET] = command;
  bytes[LENGTH - 1] = END;
  for (const { strip, name, offset, fields } of CONTROLS) {
    const value = strip === null ? layout.master : layout.strips[strip][name];
    fields.forEach((field, i) => {
      let byte = value[field];
      if (field === 'channel') byte -= 1;
      if (field === 'type') byte = TYPES.indexOf(byte);
      bytes[offset + i] = byte;
    });
  }
  return bytes;
}

/** Returns a list of problems with a message; empty means it is well formed. */
function check(bytes) {
  if (bytes.length !== LENGTH) return [`length is ${bytes.length}, expected ${LENGTH}`];
  const hex = (b) => b.toString(16).toUpperCase().padStart(2, '0');
  const errors = [];
  HEADER.forEach((expected, i) => {
    const allowed = i === COMMAND_OFFSET ? [CMD_WRITE, CMD_FILE] : [expected];
    if (!allowed.includes(bytes[i])) {
      errors.push(`header byte ${i} is ${hex(bytes[i])}, expected ${allowed.map(hex).join(' or ')}`);
    }
  });
  if (bytes[LENGTH - 1] !== END) errors.push(`last byte is ${hex(bytes[LENGTH - 1])}, expected F7`);

  const limits = { channel: 15, type: 1, cc: 127, number: 127 };
  for (const { label, offset, fields } of CONTROLS) {
    fields.forEach((field, i) => {
      const byte = bytes[offset + i];
      if (byte > limits[field]) {
        errors.push(`${label}: ${field} byte at offset ${offset + i} is ${hex(byte)}, out of range`);
      }
    });
  }
  return errors;
}

/** 146-byte message to a layout object. Throws if the message is malformed. */
function decode(bytes) {
  const errors = check(bytes);
  if (errors.length) throw new Error(errors.join('\n'));

  const layout = { strips: {} };
  for (const { strip, name, offset, fields } of CONTROLS) {
    const value = {};
    fields.forEach((field, i) => {
      const byte = bytes[offset + i];
      if (field === 'channel') value[field] = byte + 1;
      else if (field === 'type') value[field] = TYPES[byte];
      else value[field] = byte;
    });
    if (strip === null) layout.master = value;
    else (layout.strips[strip] ??= {})[name] = value;
  }
  return layout;
}

/** A copy of a message with the command byte set to "write to device". */
function toDevice(bytes) {
  const copy = Buffer.from(bytes);
  copy[COMMAND_OFFSET] = CMD_WRITE;
  return copy;
}

/** One line per control that differs, e.g. "S3 mute: note 40 -> cc 40". */
function diff(a, b) {
  const [from, to] = [decode(a), decode(b)];
  const lines = [];
  for (const { strip, name, label } of CONTROLS) {
    const pick = (layout) => (strip === null ? layout.master : layout.strips[strip][name]);
    const [x, y] = [pick(from), pick(to)];
    const describe = (v) => {
      const message = v.type === undefined ? `cc ${v.cc}` : `${v.type} ${v.number}`;
      return x.channel === y.channel ? message : `ch ${v.channel} ${message}`;
    };
    if (describe(x) !== describe(y)) lines.push(`${label}: ${describe(x)} -> ${describe(y)}`);
  }
  return lines;
}

module.exports = {
  LENGTH,
  CMD_WRITE,
  CMD_FILE,
  CONTROLS,
  validate,
  encode,
  check,
  decode,
  toDevice,
  diff,
};
