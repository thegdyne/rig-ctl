'use strict';

// Launchpad Mini MK3 Custom Mode SysEx layout verified against captures in
// test/fixtures/custom-*.syx:
//   0..7:       f0 00 20 29 02 0d 20 00
//   8..9:       45 40
//   10:         slot byte (0x04 = drums, 0x05 = keys, 0x06 = user)
//   11:         0x20
//   12:         name length (uint7)
//   13..13+N-1: ASCII mode name
//   +0..+2:     preamble 21 01 00
//   next 640B:  64 pad records x 10 bytes (index 0..63, top-left to bottom-right)
//   tail..end:  32-byte tail + f7

const HEADER = [0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x20, 0x00];
const PAD_COUNT = 64;
const PAD_RECORD_SIZE = 10;
const PREAMBLE = [0x21, 0x01, 0x00];

const DEFAULT_TAIL = [
  0x40, 0x40, 0x40, 0x41, 0x40, 0x42, 0x40, 0x43,
  0x40, 0x44, 0x40, 0x45, 0x40, 0x46, 0x40, 0x47,
  0x00, 0x15, 0x01, 0x15, 0x02, 0x00, 0x06, 0x00,
  0x07, 0x00, 0x08, 0x00, 0x05, 0x00, 0x04, 0x43,
];

const SLOT_TO_BYTE = {
  drums: 0x04,
  keys: 0x05,
  user: 0x06,
};

const BYTE_TO_SLOT = {
  0x04: 'drums',
  0x05: 'keys',
  0x06: 'user',
};

function isByte7(value) {
  return Number.isInteger(value) && value >= 0x00 && value <= 0x7f;
}

function posToIndex(key) {
  if (!/^[1-8][1-8]$/.test(String(key))) return -1;
  const pos = Number(key);
  const row = Math.floor(pos / 10);
  const col = pos % 10;
  return (8 - row) * 8 + (col - 1);
}

function indexToPos(index) {
  const row = 8 - Math.floor(index / 8);
  const col = (index % 8) + 1;
  return row * 10 + col;
}

function factoryPad(index) {
  const row = Math.floor(index / 8);
  const col = index % 8;
  const note = col < 4
    ? 64 - 4 * row + col
    : 96 - 4 * row + (col - 4);
  return { index, note, channel: 'global', colour: 0 };
}

function encodeChannel(channel) {
  if (channel === 'global' || channel === undefined) {
    return [0x10, 0x40];
  }
  if (Number.isInteger(channel) && channel >= 1 && channel <= 16) {
    return [0x10 + (channel - 1), 0x00];
  }
  throw new Error(`custom-mode: invalid channel ${JSON.stringify(channel)}`);
}

function decodeChannel(chanByte, flagByte) {
  if (flagByte === 0x40) {
    if (chanByte !== 0x10) {
      throw new Error(`custom-mode: unexpected global channel pair 0x${chanByte.toString(16)} 0x40`);
    }
    return 'global';
  }
  if (flagByte === 0x00 && chanByte >= 0x10 && chanByte <= 0x1f) {
    return chanByte - 0x0f;
  }
  throw new Error(`custom-mode: invalid channel bytes 0x${chanByte.toString(16)} 0x${flagByte.toString(16)}`);
}

function parseCustomMode(message) {
  const bytes = Array.isArray(message) ? message : Array.from(message);
  if (!Array.isArray(bytes) || bytes.length < 16 || bytes[bytes.length - 1] !== 0xf7) {
    throw new Error('custom-mode: invalid or truncated SysEx message');
  }
  for (const b of bytes) {
    if (!isByte7(b) && b !== 0xf0 && b !== 0xf7) {
      throw new Error('custom-mode: non-MIDI byte in message');
    }
  }
  for (let i = 0; i < HEADER.length; i += 1) {
    if (bytes[i] !== HEADER[i]) {
      throw new Error('custom-mode: unexpected SysEx header');
    }
  }
  if (bytes[8] !== 0x45 || bytes[9] !== 0x40) {
    throw new Error('custom-mode: unexpected custom mode command bytes');
  }
  const slot = BYTE_TO_SLOT[bytes[10]];
  if (!slot) {
    throw new Error(`custom-mode: unsupported slot byte 0x${bytes[10].toString(16)}`);
  }
  if (bytes[11] !== 0x20) {
    throw new Error('custom-mode: missing 0x20 marker before name');
  }
  const nameLen = bytes[12];
  const nameStart = 13;
  const nameEnd = nameStart + nameLen;
  const preambleEnd = nameEnd + PREAMBLE.length;
  const padsEnd = preambleEnd + PAD_COUNT * PAD_RECORD_SIZE;
  if (padsEnd >= bytes.length) {
    throw new Error('custom-mode: message too short for header, name, and 64 pads');
  }
  for (let i = 0; i < PREAMBLE.length; i += 1) {
    if (bytes[nameEnd + i] !== PREAMBLE[i]) {
      throw new Error('custom-mode: invalid preamble before pad records');
    }
  }
  for (let i = nameStart; i < nameEnd; i += 1) {
    if (bytes[i] < 0x20 || bytes[i] > 0x7e) {
      throw new Error('custom-mode: non-printable ASCII in mode name');
    }
  }
  const name = Buffer.from(bytes.slice(nameStart, nameEnd)).toString('ascii');

  const pads = [];
  for (let p = 0; p < PAD_COUNT; p += 1) {
    const base = preambleEnd + p * PAD_RECORD_SIZE;
    if (bytes[base] !== 0x48) {
      throw new Error(`custom-mode: pad ${p} missing 0x48 marker`);
    }
    if (bytes[base + 1] !== p) {
      throw new Error(`custom-mode: pad ${p} index mismatch (0x${bytes[base + 1].toString(16)})`);
    }
    if (bytes[base + 2] !== 0x01) {
      throw new Error(`custom-mode: pad ${p} unexpected flag byte 0x${bytes[base + 2].toString(16)}`);
    }
    if (bytes[base + 4] !== 0x00 || bytes[base + 7] !== 0x00 || bytes[base + 8] !== 0x00) {
      throw new Error(`custom-mode: pad ${p} has non-zero reserved byte`);
    }
    const colour = bytes[base + 3];
    const channel = decodeChannel(bytes[base + 5], bytes[base + 6]);
    const note = bytes[base + 9];
    if (!isByte7(colour) || !isByte7(note)) {
      throw new Error(`custom-mode: pad ${p} note or colour out of 0..127 range`);
    }
    pads.push({ index: p, note, channel, colour });
  }

  const tail = bytes.slice(padsEnd, bytes.length - 1);
  return {
    custom: {
      slot,
      name,
      pads,
      tail,
    },
  };
}

function validatePadFields(pad, prefix, errors, allowDefaults) {
  if (!pad || typeof pad !== 'object' || Array.isArray(pad)) {
    errors.push(`${prefix}: must be an object`);
    return;
  }
  const allowed = allowDefaults ? new Set(["note", "channel", "colour"]) : new Set(["index", "note", "channel", "colour"]);
  for (const key of Object.keys(pad)) {
    if (!allowed.has(key)) {
      errors.push(`${prefix}.${key}: unknown field`);
    }
  }
  if (!allowDefaults || pad.note !== undefined) {
    if (!isByte7(pad.note)) {
      errors.push(`${prefix}.note: must be an integer 0..127`);
    }
  }
  if (!allowDefaults || pad.colour !== undefined) {
    if (!isByte7(pad.colour)) {
      errors.push(`${prefix}.colour: must be an integer 0..127`);
    }
  }
  if (!allowDefaults || pad.channel !== undefined) {
    try {
      encodeChannel(pad.channel);
    } catch (err) {
      errors.push(`${prefix}.channel: ${err.message}`);
    }
  }
}

function validateCustomLayout(layout) {
  const errors = [];
  if (!layout || typeof layout !== 'object' || Array.isArray(layout) || !layout.custom || typeof layout.custom !== 'object' || Array.isArray(layout.custom)) {
    errors.push('custom: missing custom layout object');
    return errors;
  }
  for (const key of Object.keys(layout)) {
    if (key !== 'custom') {
      errors.push(`${key}: unknown top-level key`);
    }
  }
  const allowedCustom = new Set(['slot', 'name', 'pads', 'tail']);
  for (const key of Object.keys(layout.custom)) {
    if (!allowedCustom.has(key)) {
      errors.push(`custom.${key}: unknown field`);
    }
  }
  const { slot, name, pads, tail } = layout.custom;
  if (!['drums', 'keys', 'user'].includes(slot)) {
    errors.push(`custom.slot: must be "drums", "keys", or "user", got ${JSON.stringify(slot)}`);
  }
  if (typeof name !== 'string' || name.length === 0 || name.length > 127) {
    errors.push('custom.name: must be a non-empty string up to 127 characters');
  } else {
    for (let i = 0; i < name.length; i += 1) {
      const code = name.charCodeAt(i);
      if (code < 0x20 || code > 0x7e) {
        errors.push(`custom.name: non-printable character at index ${i}`);
        break;
      }
    }
  }

  const isSparse = pads && typeof pads === 'object' && !Array.isArray(pads);
  if (Array.isArray(pads)) {
    if (pads.length !== PAD_COUNT) {
      errors.push(`custom.pads: must be an array of ${PAD_COUNT} pads`);
      return errors;
    }
    for (let i = 0; i < pads.length; i += 1) {
      if (pads[i] && pads[i].index !== undefined && pads[i].index !== i) {
        errors.push(`custom.pads[${i}].index: expected ${i}, got ${pads[i].index}`);
      }
      validatePadFields(pads[i], `custom.pads[${i}]`, errors, false);
    }
  } else if (isSparse) {
    for (const [key, pad] of Object.entries(pads)) {
      if (posToIndex(key) < 0) {
        errors.push(`custom.pads.${key}: position must be 11..88 (row 1..8, col 1..8)`);
        continue;
      }
      validatePadFields(pad, `custom.pads.${key}`, errors, true);
    }
  } else {
    errors.push(`custom.pads: must be an array of ${PAD_COUNT} pads or a sparse object keyed by 11..88`);
    return errors;
  }

  if (tail !== undefined) {
    if (!Array.isArray(tail) || tail.length === 0 || !tail.every(isByte7)) {
      errors.push('custom.tail: must be a non-empty array of bytes in 0..127');
    }
  } else if (!isSparse) {
    errors.push('custom.tail: must be a non-empty array of bytes in 0..127');
  }

  return errors;
}

function expandPads(pads) {
  if (Array.isArray(pads)) return pads;
  const full = Array.from({ length: PAD_COUNT }, (_, i) => factoryPad(i));
  for (const [key, override] of Object.entries(pads)) {
    const idx = posToIndex(key);
    full[idx] = { ...full[idx], ...override, index: idx };
  }
  return full;
}

function buildCustomMode(layout) {
  const errors = validateCustomLayout(layout);
  if (errors.length > 0) {
    throw new Error(`custom-mode: ${errors.join('; ')}`);
  }
  const { slot, name, pads, tail } = layout.custom;
  const slotByte = SLOT_TO_BYTE[slot];
  const nameBytes = Array.from(Buffer.from(name, 'ascii'));
  const resolvedPads = expandPads(pads);
  const resolvedTail = tail || DEFAULT_TAIL;

  const out = [
    ...HEADER,
    0x45,
    0x40,
    slotByte,
    0x20,
    nameBytes.length,
    ...nameBytes,
    ...PREAMBLE,
  ];
  for (let i = 0; i < PAD_COUNT; i += 1) {
    const pad = resolvedPads[i];
    const [chanByte, flagByte] = encodeChannel(pad.channel);
    out.push(0x48, i, 0x01, pad.colour, 0x00, chanByte, flagByte, 0x00, 0x00, pad.note);
  }
  out.push(...resolvedTail, 0xf7);
  return [Buffer.from(out)];
}

module.exports = {
  parseCustomMode,
  buildCustomMode,
  validateCustomLayout,
  posToIndex,
  indexToPos,
};
