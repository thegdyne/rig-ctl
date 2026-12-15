'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const device = require('../index.js');

const FIXTURES = path.join(__dirname, 'fixtures');

describe('launchpad-mini-mk3 custom modes', () => {
  it('round-trips every captured custom mode fixture', () => {
    const files = fs.readdirSync(FIXTURES).filter((f) => f.startsWith('custom-') && f.endsWith('.syx')).sort();
    assert.ok(files.length > 0);
    for (const file of files) {
      const raw = fs.readFileSync(path.join(FIXTURES, file));
      assert.deepEqual(device.check(raw), []);
      const decoded = device.decode(raw);
      assert.equal(decoded.custom.pads.length, 64);
      const rebuilt = Buffer.concat(device.build(decoded));
      assert.deepEqual(rebuilt, raw);
    }
  });

  it('diffs note, channel, colour, and slot changes per pad', () => {
    const userSyx = fs.readFileSync(path.join(FIXTURES, 'custom-04-user.syx'));
    const noteSyx = fs.readFileSync(path.join(FIXTURES, 'custom-05-note.syx'));
    const chanSyx = fs.readFileSync(path.join(FIXTURES, 'custom-06-chan.syx'));
    const colourSyx = fs.readFileSync(path.join(FIXTURES, 'custom-07-colour.syx'));
    const keysSyx = fs.readFileSync(path.join(FIXTURES, 'custom-08-keys.syx'));

    assert.ok(device.diff(userSyx, noteSyx).includes('pad 0: note 64 -> 65'));
    assert.ok(device.diff(noteSyx, chanSyx).includes('pad 0: channel global -> 2'));
    assert.ok(device.diff(chanSyx, colourSyx).includes('pad 0: colour 0 -> 108'));
    assert.deepEqual(device.diff(colourSyx, keysSyx), ['slot: user -> keys']);
  });

  it('refuses incomplete custom layouts and invalid raw bytes', () => {
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Breaks' } }).length > 0);
    assert.throws(() => device.build({ custom: { slot: 'user', name: 'Breaks' } }));
    assert.ok(device.validate({ custom: { raw: [999, 'x'] } }).length > 0);
    assert.ok(device.check(Buffer.from('f0002029020d200045400420024142f7', 'hex')).length > 0);
  });

  it('applies name edits on decoded layouts and rejects multi-message custom decode', () => {
    const syx = fs.readFileSync(path.join(FIXTURES, 'custom-05-note.syx'));
    const decoded = device.decode(syx);
    decoded.custom.name = 'Renamed Mode';
    const rebuilt = Buffer.concat(device.build(decoded));
    assert.equal(device.decode(rebuilt).custom.name, 'Renamed Mode');
    assert.throws(() => device.decode(Buffer.concat([syx, syx])));
  });
});
