'use strict';
// The device module contract and loader. A device is devices/<id>/index.js; nothing
// outside that folder needs to change to add one.
//
// Required exports:
//   id                    folder name, as typed in "rig <id> ..."
//   portMatch             RegExp matching the device's MIDI port name
//   validate(layout)      list of errors naming control and field; nothing clamped
//   build(layout, base?)  array of SysEx messages (Buffers) ready to send
//   decode(input)         layout object; input is an array of messages or file bytes
//   diff(a, b)            human-readable lines, empty if the same; inputs as for decode
//   check(input)          list of framing, length, checksum and range errors
// Optional exports:
//   name                  display name for messages (default: id)
//   toDevice(message)     the form of a message the device accepts, applied before send
//   saveFormat            { extension, build(layout) } for "rig <id> build --file"
//   request()             message asking the device for its state
//   live                  live driver
//   dumpLength            bytes in the dump the device sends; enables "rig <id> receive"
//   covers(layout)        function saying whether a diff line is within the layout; for a
//                         device whose dump holds more than one layout
//   sendPrompt            what to do by hand on the device before a send
//   commands              { name(args, { dumps }) -> exit status } replacing or adding
//                         "rig <id> <name>"
const fs = require('node:fs');
const path = require('node:path');

const DEVICES = path.join(__dirname, '..', 'devices');

const FUNCTIONS = ['validate', 'build', 'decode', 'diff', 'check'];
const OPTIONAL_FUNCTIONS = ['toDevice', 'request', 'covers'];

class DeviceError extends Error {}

/** Returns a list of ways a module breaks the contract; empty means it conforms. */
function contractErrors(device, id) {
  const errors = [];
  if (device.id !== id) errors.push(`id must be "${id}", the folder name`);
  const { portMatch } = device;
  if (!(portMatch instanceof RegExp)) errors.push('portMatch must be a RegExp');
  else if (portMatch.global || portMatch.sticky) errors.push('portMatch must not use g or y');
  for (const name of FUNCTIONS) {
    if (typeof device[name] !== 'function') errors.push(`${name} must be a function`);
  }
  for (const name of OPTIONAL_FUNCTIONS) {
    if (device[name] !== undefined && typeof device[name] !== 'function') {
      errors.push(`${name} must be a function if present`);
    }
  }
  return errors;
}

/** Ids of the devices present. */
const ids = (root = DEVICES) =>
  fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

/** Loads one device module and checks it against the contract. */
function load(id, root = DEVICES) {
  if (!ids(root).includes(id)) throw new DeviceError(`unknown device "${id}"; see "rig devices"`);
  const device = require(path.join(root, id));
  const errors = contractErrors(device, id);
  if (errors.length) throw new DeviceError(`device ${id}: ${errors.join('; ')}`);
  return device;
}

module.exports = { DeviceError, contractErrors, ids, load };
