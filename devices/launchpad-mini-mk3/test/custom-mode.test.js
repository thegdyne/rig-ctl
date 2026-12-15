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
    assert.ok(files.length >= 7);
    for (const file of files) {
      const raw = fs.readFileSync(path.join(FIXTURES, file));
      assert.deepEqual(device.check(raw), []);
      const decoded = device.decode(raw);
      assert.equal(decoded.custom.pads.length, 64);
      assert.equal(decoded.custom.pads[0]._meta, undefined);
      const rebuilt = Buffer.concat(device.build(decoded));
      assert.deepEqual(rebuilt, raw);
    }
  });

  it('diffs note, channel (including ch 1 vs global), colour, and slot changes', () => {
    const userSyx = fs.readFileSync(path.join(FIXTURES, 'custom-04-user.syx'));
    const noteSyx = fs.readFileSync(path.join(FIXTURES, 'custom-05-note.syx'));
    const chanSyx = fs.readFileSync(path.join(FIXTURES, 'custom-06-chan.syx'));
    const colourSyx = fs.readFileSync(path.join(FIXTURES, 'custom-07-colour.syx'));
    const keysSyx = fs.readFileSync(path.join(FIXTURES, 'custom-08-keys.syx'));
    const ch1Syx = fs.readFileSync(path.join(FIXTURES, 'custom-09-ch1.syx'));

    assert.ok(device.diff(userSyx, noteSyx).includes('pad 81: note 64 -> 65'));
    assert.ok(device.diff(noteSyx, chanSyx).includes('pad 81: channel global -> 2'));
    assert.ok(device.diff(chanSyx, colourSyx).includes('pad 81: colour 0 -> 108'));
    assert.deepEqual(device.diff(colourSyx, keysSyx), ['slot: drums -> keys']);
    assert.deepEqual(device.diff(keysSyx, ch1Syx), ['slot: keys -> user', 'pad 81: channel 2 -> 1']);

    const ch1 = device.decode(ch1Syx);
    assert.equal(ch1.custom.pads[0].channel, 1);
    ch1.custom.pads[0].channel = 'global';
    const rebuiltGlobal = Buffer.concat(device.build(ch1));
    assert.deepEqual(device.diff(ch1Syx, rebuiltGlobal), ['pad 81: channel 1 -> global']);
  });

  it('refuses incomplete custom layouts, bad raw bytes, and mixed custom/LED diffs', () => {
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Breaks' } }).length > 0);
    assert.throws(() => device.build({ custom: { slot: 'user', name: 'Breaks' } }));
    assert.ok(device.validate({ custom: { raw: [999, 'x'] } }).length > 0);
    assert.ok(device.check(Buffer.from('f0002029020d200045400420024142f7', 'hex')).length > 0);

    const customSyx = fs.readFileSync(path.join(FIXTURES, 'custom-09-ch1.syx'));
    const ledSyx = device.protocol.setLeds([[11, 5]]);
    assert.throws(() => device.diff(customSyx, ledSyx), /cannot diff a custom mode message against an LED message/);
  });

  it('applies name edits on decoded layouts and rejects multi-message custom decode', () => {
    const syx = fs.readFileSync(path.join(FIXTURES, 'custom-05-note.syx'));
    const decoded = device.decode(syx);
    decoded.custom.name = 'Renamed Mode';
    const rebuilt = Buffer.concat(device.build(decoded));
    assert.equal(device.decode(rebuilt).custom.name, 'Renamed Mode');
    assert.throws(() => device.decode(Buffer.concat([syx, syx])));
  });

  it('builds sparse 11..88 custom layouts identically to custom-10-rig-user.syx', () => {
    const layout = {
      custom: {
        slot: 'user',
        name: 'Rig Test User',
        pads: {
          81: { note: 60, channel: 1, colour: 5 },
          82: { note: 62, channel: 2, colour: 21 },
        },
      },
    };
    const expected = fs.readFileSync(path.join(FIXTURES, 'custom-10-rig-user.syx'));
    assert.deepEqual(device.validate(layout), []);
    const built = Buffer.concat(device.build(layout));
    assert.deepEqual(built, expected);
  });

  it('rejects invalid sparse positions, unknown keys, and mismatched array pad indices', () => {
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Bad', pads: { 99: { note: 60 } } } }).length > 0);
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Bad', pads: { 81: { note: 60, chanel: 3 } } } }).some((e) => e.includes('chanel')));
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Bad', nmae: 'Y', pads: {} } }).some((e) => e.includes('nmae')));
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Bad', pads: {} }, pages: [] }).some((e) => e.includes('pages')));
    const decoded = device.decode(fs.readFileSync(path.join(FIXTURES, 'custom-09-ch1.syx')));
    decoded.custom.pads[0].index = 5;
    assert.ok(device.validate(decoded).some((e) => e.includes('index')));
  });
});
