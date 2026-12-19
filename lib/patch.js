'use strict';
// Patches: patches/<name>.json names one layout per device, to set the rig up in one go.
//
//   { "name": "...", "layouts": { "<device id>": "layouts/<device>/<file>.json" }, "note": "..." }
//
// note is optional. Layout paths are relative to the repo root.
const fs = require('node:fs');
const path = require('node:path');
const devices = require('./device.js');

const ROOT = path.join(__dirname, '..');
const PATCHES = path.join(ROOT, 'patches');

class PatchError extends Error {}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new PatchError(`${file}: ${error.message}`);
  }
}

/** Names of the patches present. */
const names = (dir = PATCHES) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((file) => file.endsWith('.json'))
        .map((file) => path.basename(file, '.json'))
        .sort()
    : [];

/** The patch file itself, checked; its layouts are not opened. */
function read(name, dir = PATCHES) {
  if (!names(dir).includes(name)) {
    throw new PatchError(`unknown patch "${name}"; see "rig patch list"`);
  }
  const file = path.join(dir, `${name}.json`);
  const patch = readJson(file);
  const errors = [];
  if (!isObject(patch)) errors.push('must be an object');
  else {
    if (typeof patch.name !== 'string' || !patch.name) errors.push('name must be text');
    if (!isObject(patch.layouts) || !Object.keys(patch.layouts).length) {
      errors.push('layouts must name at least one device');
    } else {
      for (const [id, layout] of Object.entries(patch.layouts)) {
        if (typeof layout !== 'string') errors.push(`layouts.${id} must be a path`);
      }
    }
    if (patch.note !== undefined && typeof patch.note !== 'string') errors.push('note must be text');
  }
  if (errors.length) throw new PatchError(errors.map((e) => `${file}: ${e}`).join('\n'));
  return patch;
}

/**
 * A patch with every device loaded and every layout read and validated, so that nothing
 * is sent from a patch that is only partly usable.
 * Returns { name, note, items: [{ device, file, layout }] }.
 */
function load(name, dir = PATCHES) {
  const patch = read(name, dir);
  const errors = [];
  const items = Object.entries(patch.layouts).map(([id, file]) => {
    const device = devices.load(id);
    const layout = readJson(path.resolve(ROOT, file));
    errors.push(...device.validate(layout).map((e) => `${file}: ${e}`));
    return { device, file, layout };
  });
  if (errors.length) throw new PatchError(errors.join('\n'));
  return { name: patch.name, note: patch.note, items };
}

/**
 * The bytes to send for one item, and how they differ from what the device holds.
 * held is the device's dump or the last thing sent to it.
 * Throws if anything outside the layout would change.
 */
function plan({ device, file, layout }, held) {
  const messages = device.build(layout, device.dumpLength ? held : undefined);
  const bytes = Buffer.concat(device.toDevice ? messages.map((m) => device.toDevice(m)) : messages);
  const lines = held ? device.diff(held, bytes) : null;
  if (lines && device.covers) {
    const covered = device.covers(layout);
    const others = lines.filter((line) => !covered(line));
    if (others.length) {
      throw new PatchError(
        `${file} would change more than its own setup; nothing sent to the ${device.name}:\n  ${others.join('\n  ')}`,
      );
    }
  }
  return { bytes, lines };
}

module.exports = { PatchError, names, read, load, plan };
