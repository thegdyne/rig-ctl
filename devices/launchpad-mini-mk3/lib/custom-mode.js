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
//   next 640B:  64 pad records x 10 bytes (index 0..63)
//   tail..end:  33-byte tail + f7

const HEADER = [0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x20, 0x00];
const PAD_COUNT = 64;
const PAD_RECORD_SIZE = 10;
const PREAMBLE = [0x21, 0x01, 0x00];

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

function validateCustomLayout(layout) {
  const errors = [];
  if (!layout || typeof layout !== 'object' || !layout.custom || typeof layout.custom !== 'object') {
    errors.push('custom: missing custom layout object');
    return errors;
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
  if (!Array.isArray(pads) || pads.length !== PAD_COUNT) {
    errors.push(`custom.pads: must be an array of ${PAD_COUNT} pads`);
    return errors;
  }
  for (let i = 0; i < pads.length; i += 1) {
    const pad = pads[i];
    if (!pad || typeof pad !== 'object') {
      errors.push(`custom.pads[${i}]: must be an object`);
      continue;
    }
    if (!isByte7(pad.note)) {
      errors.push(`custom.pads[${i}].note: must be an integer 0..127`);
    }
    if (!isByte7(pad.colour)) {
      errors.push(`custom.pads[${i}].colour: must be an integer 0..127`);
    }
    try {
      encodeChannel(pad.channel);
    } catch (err) {
      errors.push(`custom.pads[${i}].channel: ${err.message}`);
    }
  }
  if (!Array.isArray(tail) || tail.length === 0 || !tail.every(isByte7)) {
    errors.push('custom.tail: must be a non-empty array of bytes in 0..127');
  }
  return errors;
}

function buildCustomMode(layout) {
  const errors = validateCustomLayout(layout);
  if (errors.length > 0) {
    throw new Error(`custom-mode: ${errors.join('; ')}`);
  }
  const { slot, name, pads, tail } = layout.custom;
  const slotByte = SLOT_TO_BYTE[slot];
  const nameBytes = Array.from(Buffer.from(name, 'ascii'));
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
    const pad = pads[i];
    const [chanByte, flagByte] = encodeChannel(pad.channel);
    out.push(0x48, i, 0x01, pad.colour, 0x00, chanByte, flagByte, 0x00, 0x00, pad.note);
  }
  out.push(...tail, 0xf7);
  return [Buffer.from(out)];
}

module.exports = {
  parseCustomMode,
  buildCustomMode,
  validateCustomLayout,
};
