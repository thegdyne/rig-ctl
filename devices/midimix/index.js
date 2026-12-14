'use strict';
// Akai MIDImix behind the device contract (lib/device.js). One 146-byte message.
const sysex = require('./lib/midimix-sysex.js');

const bytes = (input) => (Array.isArray(input) ? Buffer.concat(input) : input);

module.exports = {
  id: 'midimix',
  name: 'MIDI Mix',
  portMatch: /midi ?mix/i,
  validate: sysex.validate,
  build: (layout) => [sysex.encode(layout)],
  decode: (input) => sysex.decode(bytes(input)),
  diff: (a, b) => sysex.diff(bytes(a), bytes(b)),
  check: (input) => sysex.check(bytes(input)),
  toDevice: sysex.toDevice,
  // The .midimix file the Akai editor opens.
  saveFormat: {
    extension: 'midimix',
    build: (layout) => [sysex.encode(layout, sysex.CMD_FILE)],
  },
};
