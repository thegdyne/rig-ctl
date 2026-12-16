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
//   64 pads:    variable-length records (0x00..0x3f), header = 0x40 + payloadLen
//                 40 <idx>                                                   (empty, 2B)
//                 48 <idx> 01 <col> 00 <mode|ch> <chanFlag> 00 00 <note>     (note, 10B)
//                 49 <idx> 02 <col> 00 <mode|ch> <chanFlag> 00 <cc> <on> <off> (cc, 11B)
//                 49 <idx> 03 <col> 00 <0x20|ch> <chanFlag> 00 00 <pc> <pc>  (pc, 11B)
//   8 faders:   variable-length records (0x40..0x47)
//                 40 <0x40+i>                                                (empty, 2B)
//                 48 <0x40+i> 02 <col> 00 <ch> <chanFlag|0x08|bipolar> 00 <cc> 7f (10B)
//   16B footer: 00 <onCol> 01 <onCol> 02 00 06 00 07 00 08 00 05 <orient> 04 <byte15>
//   end:        f7

const HEADER = [0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x20, 0x00];
const PAD_COUNT = 64;
const FADER_COUNT = 8;
const PREAMBLE = [0x21, 0x01, 0x00];

const FOOTER_LEN = 16;
const FOOTER_MID_CONST = [0x02, 0x00, 0x06, 0x00, 0x07, 0x00, 0x08, 0x00];
const DEFAULT_ON_COLOUR = 0x15;
// Footer byte 15: 0x42, bit 0 set = LEDs left to the host (factory User mode, 0x43).
// With it set, pads stay dark on the device (hardware check 2026-12-15).
const FOOTER_BYTE15_BASE = 0x42;

const SLOT_TO_BYTE = { drums: 0x04, keys: 0x05, user: 0x06 };
const BYTE_TO_SLOT = { 0x04: 'drums', 0x05: 'keys', 0x06: 'user' };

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

function encodeChannelNibble(channel, highNibble, extraFlag = 0x00) {
  if (channel === 'global' || channel === undefined) {
    return [highNibble, 0x40 | extraFlag];
  }
  if (Number.isInteger(channel) && channel >= 1 && channel <= 16) {
    return [highNibble | (channel - 1), extraFlag];
  }
  throw new Error(`custom-mode: invalid channel ${JSON.stringify(channel)}`);
}

function decodeChannelNibble(chanByte, flagByte, allowedFlags = [0x00, 0x40]) {
  if (!allowedFlags.includes(flagByte)) {
    throw new Error(`custom-mode: invalid channel flag 0x${flagByte.toString(16)}`);
  }
  const low = chanByte & 0x0f;
  if (flagByte & 0x40) {
    if (low !== 0) {
      throw new Error(`custom-mode: unexpected global channel byte 0x${chanByte.toString(16)}`);
    }
    return 'global';
  }
  return low + 1;
}

function faderCoveredIndices(faderIndex, orientation) {
  const indices = [];
  for (let i = 0; i < 8; i += 1) {
    indices.push(orientation === 'vertical' ? i * 8 + faderIndex : faderIndex * 8 + i);
  }
  return indices;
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
  if (preambleEnd >= bytes.length) {
    throw new Error('custom-mode: message too short for header and name');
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

  let pos = preambleEnd;
  const end = bytes.length - 1;
  const pads = [];

  for (let p = 0; p < PAD_COUNT; p += 1) {
    if (pos + 2 > end) {
      throw new Error(`custom-mode: truncated at pad ${p}`);
    }
    const headerByte = bytes[pos];
    if (headerByte < 0x40 || headerByte > 0x4f) {
      throw new Error(`custom-mode: pad ${p} invalid record header 0x${headerByte.toString(16)}`);
    }
    const payloadLen = headerByte - 0x40;
    if (pos + 2 + payloadLen > end) {
      throw new Error(`custom-mode: pad ${p} record exceeds message length`);
    }
    if (bytes[pos + 1] !== p) {
      throw new Error(`custom-mode: pad ${p} index mismatch (0x${bytes[pos + 1].toString(16)})`);
    }

    if (payloadLen === 0) {
      pads.push({ index: p, type: 'empty' });
    } else {
      const widgetType = bytes[pos + 2];
      const colour = bytes[pos + 3];
      if (bytes[pos + 4] !== 0x00 || bytes[pos + 7] !== 0x00) {
        throw new Error(`custom-mode: pad ${p} has non-zero reserved byte`);
      }
      if (widgetType === 0x01 && payloadLen === 8) {
        if (bytes[pos + 8] !== 0x00) {
          throw new Error(`custom-mode: pad ${p} has non-zero reserved byte`);
        }
        const modeNibble = bytes[pos + 5] & 0x70;
        if (modeNibble !== 0x10 && modeNibble !== 0x30) {
          throw new Error(`custom-mode: pad ${p} unexpected note mode 0x${modeNibble.toString(16)}`);
        }
        const channel = decodeChannelNibble(bytes[pos + 5], bytes[pos + 6]);
        const note = bytes[pos + 9];
        pads.push({
          index: p,
          type: 'note',
          mode: modeNibble === 0x30 ? 'toggle' : 'momentary',
          note,
          channel,
          colour,
        });
      } else if (widgetType === 0x02 && payloadLen === 9) {
        const modeNibble = bytes[pos + 5] & 0x70;
        if (modeNibble !== 0x00 && modeNibble !== 0x20) {
          throw new Error(`custom-mode: pad ${p} unexpected cc mode 0x${modeNibble.toString(16)}`);
        }
        const channel = decodeChannelNibble(bytes[pos + 5], bytes[pos + 6]);
        const cc = bytes[pos + 8];
        const on = bytes[pos + 9];
        const off = bytes[pos + 10];
        const mode = modeNibble === 0x00 ? 'momentary' : (on === off ? 'trigger' : 'toggle');
        const pad = { index: p, type: 'cc', mode, cc, on, channel, colour };
        if (mode !== 'trigger') pad.off = off;
        pads.push(pad);
      } else if (widgetType === 0x03 && payloadLen === 9) {
        if (bytes[pos + 8] !== 0x00) {
          throw new Error(`custom-mode: pad ${p} pc has non-zero reserved byte`);
        }
        const modeNibble = bytes[pos + 5] & 0x70;
        if (modeNibble !== 0x20) {
          throw new Error(`custom-mode: pad ${p} unexpected pc mode 0x${modeNibble.toString(16)}`);
        }
        const channel = decodeChannelNibble(bytes[pos + 5], bytes[pos + 6]);
        const program = bytes[pos + 9];
        if (bytes[pos + 10] !== program) {
          throw new Error(`custom-mode: pad ${p} pc program bytes disagree (0x${program.toString(16)} vs 0x${bytes[pos + 10].toString(16)})`);
        }
        pads.push({ index: p, type: 'pc', program, channel, colour });
      } else {
        throw new Error(`custom-mode: pad ${p} unsupported widget type 0x${widgetType.toString(16)} (len ${payloadLen})`);
      }
    }
    pos += 2 + payloadLen;
  }

  const faders = [];
  for (let f = 0; f < FADER_COUNT; f += 1) {
    if (pos + 2 > end) {
      throw new Error(`custom-mode: truncated at fader ${f}`);
    }
    const headerByte = bytes[pos];
    const payloadLen = headerByte - 0x40;
    if (headerByte < 0x40 || headerByte > 0x4f || pos + 2 + payloadLen > end) {
      throw new Error(`custom-mode: fader ${f} invalid record header 0x${headerByte.toString(16)}`);
    }
    if (bytes[pos + 1] !== 0x40 + f) {
      throw new Error(`custom-mode: fader ${f} index mismatch (0x${bytes[pos + 1].toString(16)})`);
    }
    if (payloadLen === 8 && bytes[pos + 2] === 0x02) {
      if (bytes[pos + 4] !== 0x00 || bytes[pos + 7] !== 0x00) {
        throw new Error(`custom-mode: fader ${f} has non-zero reserved byte`);
      }
      if ((bytes[pos + 5] & 0x70) !== 0x00) {
        throw new Error(`custom-mode: fader ${f} unexpected mode nibble 0x${(bytes[pos + 5] & 0x70).toString(16)}`);
      }
      if (bytes[pos + 9] !== 0x7f) {
        throw new Error(`custom-mode: fader ${f} expected trailing 0x7f, got 0x${bytes[pos + 9].toString(16)}`);
      }
      const colour = bytes[pos + 3];
      const flagByte = bytes[pos + 6];
      const channel = decodeChannelNibble(bytes[pos + 5], flagByte, [0x08, 0x09, 0x48, 0x49]);
      const bipolar = Boolean(flagByte & 0x01);
      const cc = bytes[pos + 8];
      faders.push({ index: f, cc, channel, colour, bipolar });
    } else if (payloadLen === 8) {
      throw new Error(`custom-mode: fader ${f} unsupported widget type 0x${bytes[pos + 2].toString(16)}`);
    } else if (payloadLen !== 0) {
      throw new Error(`custom-mode: fader ${f} unsupported payload length ${payloadLen}`);
    }
    pos += 2 + payloadLen;
  }

  const footer = bytes.slice(pos, end);
  if (footer.length !== FOOTER_LEN) {
    throw new Error(`custom-mode: expected ${FOOTER_LEN}-byte footer, got ${footer.length}`);
  }
  if (footer[0] !== 0x00 || footer[2] !== 0x01 || footer[1] !== footer[3]) {
    throw new Error('custom-mode: invalid onColour pair in footer');
  }
  for (let i = 0; i < FOOTER_MID_CONST.length; i += 1) {
    if (footer[4 + i] !== FOOTER_MID_CONST[i]) {
      throw new Error(`custom-mode: unexpected footer constant at offset ${4 + i} (0x${footer[4 + i].toString(16)})`);
    }
  }
  if (footer[12] !== 0x05 || (footer[13] !== 0x00 && footer[13] !== 0x01)) {
    throw new Error(`custom-mode: invalid fader orientation in footer (0x${footer[13].toString(16)})`);
  }
  if (footer[14] !== 0x04) {
    throw new Error(`custom-mode: unexpected footer key at offset 14 (0x${footer[14].toString(16)})`);
  }
  if ((footer[15] & ~0x01) !== FOOTER_BYTE15_BASE) {
    throw new Error(`custom-mode: unexpected footer byte 15 (0x${footer[15].toString(16)})`);
  }

  const faderOrientation = footer[13] === 0x01 ? 'vertical' : 'horizontal';
  for (const fader of faders) {
    for (const idx of faderCoveredIndices(fader.index, faderOrientation)) {
      if (pads[idx].type !== 'empty') {
        throw new Error(`custom-mode: pad ${indexToPos(idx)} is covered by fader ${fader.index} and must be empty`);
      }
    }
  }

  const seenNotes = new Set();
  const seenCCs = new Set();
  const seenPCs = new Set();
  for (const pad of pads) {
    if (pad.type === 'note') {
      if (seenNotes.has(pad.note)) pad.allowDuplicate = true;
      else seenNotes.add(pad.note);
    } else if (pad.type === 'cc') {
      if (seenCCs.has(pad.cc)) pad.allowDuplicate = true;
      else seenCCs.add(pad.cc);
    } else if (pad.type === 'pc') {
      if (seenPCs.has(pad.program)) pad.allowDuplicate = true;
      else seenPCs.add(pad.program);
    }
  }
  for (const fader of faders) {
    if (seenCCs.has(fader.cc)) fader.allowDuplicate = true;
    else seenCCs.add(fader.cc);
  }

  const sparsePads = {};
  for (const pad of pads) {
    if (pad.type === 'empty') continue;
    const { index, ...rest } = pad;
    if (rest.mode === 'momentary') delete rest.mode;
    if (rest.channel === 'global') delete rest.channel;
    if (rest.colour === 0) delete rest.colour;
    if (rest.type === 'cc' && rest.mode === 'trigger') delete rest.off;
    sparsePads[indexToPos(index)] = rest;
  }

  return {
    custom: {
      slot,
      name,
      onColour: footer[1],
      faderOrientation: footer[13] === 0x01 ? 'vertical' : 'horizontal',
      hostLeds: Boolean(footer[15] & 0x01),
      pads: sparsePads,
      faders,
    },
  };
}

function validatePadFields(pad, prefix, errors, allowDefaults) {
  if (!pad || typeof pad !== 'object' || Array.isArray(pad)) {
    errors.push(`${prefix}: must be an object`);
    return;
  }
  const type = pad.type ?? 'note';
  if (!['note', 'cc', 'pc', 'empty'].includes(type)) {
    errors.push(`${prefix}.type: must be "note", "cc", "pc", or "empty"`);
    return;
  }

  const baseAllowed = allowDefaults ? [] : ['index'];
  const typeAllowed = {
    empty: ['type'],
    note: ['type', 'mode', 'note', 'channel', 'colour', 'allowDuplicate'],
    cc: ['type', 'mode', 'cc', 'on', 'off', 'channel', 'colour', 'allowDuplicate'],
    pc: ['type', 'program', 'channel', 'colour', 'allowDuplicate'],
  };
  const allowed = new Set([...baseAllowed, ...typeAllowed[type]]);
  for (const key of Object.keys(pad)) {
    if (!allowed.has(key)) {
      errors.push(`${prefix}.${key}: unknown field for ${type} pad`);
    }
  }
  if (type === 'empty') return;

  if (!allowDefaults || pad.colour !== undefined) {
    if (!isByte7(pad.colour)) {
      errors.push(`${prefix}.colour: must be an integer 0..127`);
    }
  }
  if (!allowDefaults || pad.channel !== undefined) {
    try {
      encodeChannelNibble(pad.channel, 0x00);
    } catch (err) {
      errors.push(`${prefix}.channel: ${err.message}`);
    }
  }

  if (pad.allowDuplicate !== undefined && typeof pad.allowDuplicate !== 'boolean') {
    errors.push(`${prefix}.allowDuplicate: must be a boolean`);
  }

  if (type === 'note') {
    if (pad.mode !== undefined && !['momentary', 'toggle'].includes(pad.mode)) {
      errors.push(`${prefix}.mode: must be "momentary" or "toggle"`);
    }
    if (!isByte7(pad.note)) errors.push(`${prefix}.note: must be an integer 0..127`);
  } else if (type === 'cc') {
    if (pad.mode !== undefined && !['momentary', 'toggle', 'trigger'].includes(pad.mode)) {
      errors.push(`${prefix}.mode: must be "momentary", "toggle", or "trigger"`);
    }
    if (!isByte7(pad.cc)) errors.push(`${prefix}.cc: must be an integer 0..127`);
    if (pad.on !== undefined && !isByte7(pad.on)) errors.push(`${prefix}.on: must be an integer 0..127`);
    if (pad.off !== undefined && !isByte7(pad.off)) errors.push(`${prefix}.off: must be an integer 0..127`);
    if (pad.mode === 'trigger' && pad.off !== undefined) {
      errors.push(`${prefix}.off: not allowed on cc trigger`);
    }
    if (pad.mode === 'toggle' && (pad.on ?? 127) === (pad.off ?? 0)) {
      errors.push(`${prefix}: cc toggle on and off values must differ (use mode "trigger" instead)`);
    }
  } else if (type === 'pc') {
    if (!isByte7(pad.program)) errors.push(`${prefix}.program: must be an integer 0..127`);
  }
}

function validateFader(fader, prefix, errors) {
  if (!fader || typeof fader !== 'object' || Array.isArray(fader)) {
    errors.push(`${prefix}: must be an object`);
    return;
  }
  const allowed = new Set(['index', 'cc', 'channel', 'colour', 'bipolar', 'allowDuplicate']);
  for (const key of Object.keys(fader)) {
    if (!allowed.has(key)) errors.push(`${prefix}.${key}: unknown field`);
  }
  if (!Number.isInteger(fader.index) || fader.index < 0 || fader.index >= FADER_COUNT) {
    errors.push(`${prefix}.index: must be an integer 0..7`);
  }
  if (!isByte7(fader.cc)) errors.push(`${prefix}.cc: must be an integer 0..127`);
  if (fader.colour !== undefined && !isByte7(fader.colour)) {
    errors.push(`${prefix}.colour: must be an integer 0..127`);
  }
  if (fader.bipolar !== undefined && typeof fader.bipolar !== 'boolean') {
    errors.push(`${prefix}.bipolar: must be a boolean`);
  }
  if (fader.allowDuplicate !== undefined && typeof fader.allowDuplicate !== 'boolean') {
    errors.push(`${prefix}.allowDuplicate: must be a boolean`);
  }
  if (fader.channel !== undefined) {
    try {
      encodeChannelNibble(fader.channel, 0x00);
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
    if (key !== 'custom') errors.push(`${key}: unknown top-level key`);
  }
  const allowedCustom = new Set(['slot', 'name', 'onColour', 'faderOrientation', 'hostLeds', 'pads', 'faders']);
  for (const key of Object.keys(layout.custom)) {
    if (!allowedCustom.has(key)) errors.push(`custom.${key}: unknown field`);
  }
  const { slot, name, onColour, faderOrientation, hostLeds, pads, faders } = layout.custom;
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
  if (onColour !== undefined && !isByte7(onColour)) {
    errors.push('custom.onColour: must be an integer 0..127');
  }
  if (faderOrientation !== undefined && !['horizontal', 'vertical'].includes(faderOrientation)) {
    errors.push('custom.faderOrientation: must be "horizontal" or "vertical"');
  }
  if (hostLeds !== undefined && typeof hostLeds !== 'boolean') {
    errors.push('custom.hostLeds: must be true or false');
  }

  const covered = new Set();
  const orientation = faderOrientation ?? 'horizontal';
  if (faders !== undefined) {
    if (!Array.isArray(faders)) {
      errors.push('custom.faders: must be an array');
    } else {
      const seen = new Set();
      for (let i = 0; i < faders.length; i += 1) {
        validateFader(faders[i], `custom.faders[${i}]`, errors);
        if (faders[i] && Number.isInteger(faders[i].index) && faders[i].index >= 0 && faders[i].index < FADER_COUNT) {
          if (seen.has(faders[i].index)) {
            errors.push(`custom.faders[${i}].index: duplicate fader index ${faders[i].index}`);
          }
          seen.add(faders[i].index);
          for (const idx of faderCoveredIndices(faders[i].index, orientation)) {
            covered.add(idx);
          }
        }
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
      if (covered.has(i) && pads[i] && (pads[i].type ?? 'note') !== 'empty') {
        errors.push(`custom.pads[${i}]: pad ${indexToPos(i)} is covered by a fader and must be empty`);
      }
    }
  } else if (isSparse) {
    for (const [key, pad] of Object.entries(pads)) {
      const idx = posToIndex(key);
      if (idx < 0) {
        errors.push(`custom.pads.${key}: position must be 11..88 (row 1..8, col 1..8)`);
        continue;
      }
      validatePadFields(pad, `custom.pads.${key}`, errors, true);
      if (covered.has(idx) && pad && (pad.type ?? 'note') !== 'empty') {
        errors.push(`custom.pads.${key}: pad ${key} is covered by a fader and must be empty`);
      }
    }
  } else {
    errors.push(`custom.pads: must be an array of ${PAD_COUNT} pads or a sparse object keyed by 11..88`);
    return errors;
  }

  if (errors.length === 0) {
    const primaryNote = new Map();
    const primaryCC = new Map();
    const primaryPC = new Map();
    const entries = Array.isArray(pads)
      ? pads.map((pad, i) => [`custom.pads[${i}]`, pad])
      : Object.entries(pads).map(([k, pad]) => [`custom.pads.${k}`, pad]);

    for (const [label, pad] of entries) {
      if (pad.allowDuplicate) continue;
      const type = pad.type ?? 'note';
      if (type === 'note') {
        if (primaryNote.has(pad.note)) {
          errors.push(`${label}: duplicate note ${pad.note} (already used by ${primaryNote.get(pad.note)})`);
        } else {
          primaryNote.set(pad.note, label);
        }
      } else if (type === 'cc') {
        if (primaryCC.has(pad.cc)) {
          errors.push(`${label}: duplicate cc ${pad.cc} (already used by ${primaryCC.get(pad.cc)})`);
        } else {
          primaryCC.set(pad.cc, label);
        }
      } else if (type === 'pc') {
        if (primaryPC.has(pad.program)) {
          errors.push(`${label}: duplicate program ${pad.program} (already used by ${primaryPC.get(pad.program)})`);
        } else {
          primaryPC.set(pad.program, label);
        }
      }
    }
    for (let i = 0; i < (faders || []).length; i += 1) {
      const fader = faders[i];
      if (fader.allowDuplicate) continue;
      const label = `custom.faders[${i}]`;
      if (primaryCC.has(fader.cc)) {
        errors.push(`${label}: duplicate cc ${fader.cc} (already used by ${primaryCC.get(fader.cc)})`);
      } else {
        primaryCC.set(fader.cc, label);
      }
    }
  }

  return errors;
}

function expandPads(pads, faders, orientation) {
  if (Array.isArray(pads)) return pads;
  const full = Array.from({ length: PAD_COUNT }, (_, i) => ({ index: i, type: 'empty' }));
  for (const [key, override] of Object.entries(pads)) {
    const idx = posToIndex(key);
    const type = override.type ?? 'note';
    if (type === 'empty') {
      full[idx] = { index: idx, type: 'empty' };
    } else if (type === 'note') {
      full[idx] = { index: idx, type: 'note', mode: override.mode ?? 'momentary', note: override.note, channel: override.channel ?? 'global', colour: override.colour ?? 0 };
    } else if (type === 'cc') {
      const mode = override.mode ?? 'momentary';
      const on = override.on ?? 127;
      const off = mode === 'trigger' ? on : (override.off ?? 0);
      full[idx] = { index: idx, type: 'cc', mode, cc: override.cc, on, off, channel: override.channel ?? 'global', colour: override.colour ?? 0 };
    } else if (type === 'pc') {
      full[idx] = { index: idx, type: 'pc', program: override.program, channel: override.channel ?? 'global', colour: override.colour ?? 0 };
    }
  }
  return full;
}

function encodePad(pad, index) {
  const type = pad.type ?? 'note';
  if (type === 'empty') {
    return [0x40, index];
  }
  if (type === 'note') {
    const modeNibble = pad.mode === 'toggle' ? 0x30 : 0x10;
    const [chanByte, flagByte] = encodeChannelNibble(pad.channel, modeNibble);
    return [0x48, index, 0x01, pad.colour, 0x00, chanByte, flagByte, 0x00, 0x00, pad.note];
  }
  if (type === 'cc') {
    const mode = pad.mode ?? 'momentary';
    const modeNibble = mode === 'momentary' ? 0x00 : 0x20;
    const [chanByte, flagByte] = encodeChannelNibble(pad.channel, modeNibble);
    const on = pad.on ?? 127;
    const off = mode === 'trigger' ? on : (pad.off ?? 0);
    return [0x49, index, 0x02, pad.colour, 0x00, chanByte, flagByte, 0x00, pad.cc, on, off];
  }
  if (type === 'pc') {
    const [chanByte, flagByte] = encodeChannelNibble(pad.channel, 0x20);
    return [0x49, index, 0x03, pad.colour, 0x00, chanByte, flagByte, 0x00, 0x00, pad.program, pad.program];
  }
  throw new Error(`custom-mode: unsupported pad type ${type}`);
}

function buildCustomMode(layout) {
  const errors = validateCustomLayout(layout);
  if (errors.length > 0) {
    throw new Error(`custom-mode: ${errors.join('; ')}`);
  }
  const { slot, name, onColour, faderOrientation, hostLeds, pads, faders } = layout.custom;
  const slotByte = SLOT_TO_BYTE[slot];
  const nameBytes = Array.from(Buffer.from(name, 'ascii'));
  const orientation = faderOrientation ?? 'horizontal';
  const resolvedPads = expandPads(pads, faders, orientation);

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
    out.push(...encodePad(resolvedPads[i], i));
  }

  const faderMap = new Map((faders || []).map((f) => [f.index, f]));
  for (let f = 0; f < FADER_COUNT; f += 1) {
    const fader = faderMap.get(f);
    if (!fader) {
      out.push(0x40, 0x40 + f);
    } else {
      const extraFlag = 0x08 | (fader.bipolar ? 0x01 : 0x00);
      const [chanByte, flagByte] = encodeChannelNibble(fader.channel, 0x00, extraFlag);
      out.push(0x48, 0x40 + f, 0x02, fader.colour ?? 0, 0x00, chanByte, flagByte, 0x00, fader.cc, 0x7f);
    }
  }

  const resolvedOnColour = onColour ?? DEFAULT_ON_COLOUR;
  const orientByte = orientation === 'vertical' ? 0x01 : 0x00;
  const byte15 = FOOTER_BYTE15_BASE | (hostLeds ? 0x01 : 0x00);
  out.push(
    0x00, resolvedOnColour,
    0x01, resolvedOnColour,
    ...FOOTER_MID_CONST,
    0x05, orientByte,
    0x04, byte15,
    0xf7,
  );
  return [Buffer.from(out)];
}

module.exports = {
  parseCustomMode,
  buildCustomMode,
  validateCustomLayout,
  posToIndex,
  indexToPos,
};
