const HEADER = [0xf0, 0x00, 0x20, 0x29, 0x02, 0x0d, 0x20, 0x00];
const SLOT_TO_BYTE = {
  drums: 0x03,
  keys: 0x05,
  user: 0x04
};
const BYTE_TO_SLOT = {
  0x03: 'drums',
  0x04: 'user',
  0x05: 'keys'
};

function parseCustomMode(message) {
  const bytes = Array.isArray(message) ? message : Array.from(message);
  if (bytes.length < 16 || bytes[bytes.length - 1] !== 0xf7) {
    throw new Error('custom-mode: invalid or truncated SysEx message');
  }
  for (let i = 0; i < HEADER.length; i += 1) {
    if (bytes[i] !== HEADER[i]) {
      throw new Error('custom-mode: unexpected SysEx header');
    }
  }
  const slotByte = bytes[10];
  const nameLen = bytes[12];
  const nameStart = 13;
  const nameEnd = nameStart + nameLen;
  if (nameEnd >= bytes.length) {
    throw new Error('custom-mode: name length exceeds message bounds');
  }
  const name = Buffer.from(bytes.slice(nameStart, nameEnd)).toString('ascii');
  return {
    custom: {
      slot: BYTE_TO_SLOT[slotByte] || `0x${slotByte.toString(16)}`,
      name,
      raw: bytes
    }
  };
}

function buildCustomMode(layout) {
  const errors = validateCustomLayout(layout);
  if (errors.length > 0) {
    throw new Error(`custom-mode: ${errors.join('; ')}`);
  }
  const c = layout.custom;
  if (Array.isArray(c.raw)) {
    const out = c.raw.slice();
    if (SLOT_TO_BYTE[c.slot] !== undefined) {
      out[10] = SLOT_TO_BYTE[c.slot];
    }
    return [Buffer.from(out)];
  }
  const nameBytes = Array.from(Buffer.from(c.name, 'ascii')).map((b) => b & 0x7f);
  const slotByte = SLOT_TO_BYTE[c.slot] ?? 0x04;
  return [
    Buffer.from([
      ...HEADER,
      0x45,
      0x40,
      slotByte,
      0x20,
      nameBytes.length & 0x7f,
      ...nameBytes,
      0xf7
    ])
  ];
}

function validateCustomLayout(layout) {
  const errors = [];
  if (!layout || typeof layout !== 'object' || !layout.custom || typeof layout.custom !== 'object') {
    errors.push('custom: missing custom layout object');
    return errors;
  }
  const { slot, name } = layout.custom;
  if (slot !== undefined && !['drums', 'keys', 'user'].includes(slot)) {
    errors.push(`custom.slot: unsupported slot "${slot}"`);
  }
  if (name !== undefined && typeof name !== 'string') {
    errors.push('custom.name: must be a string');
  }
  return errors;
}

module.exports = {
  parseCustomMode,
  buildCustomMode,
  validateCustomLayout
};
