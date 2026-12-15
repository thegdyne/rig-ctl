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
      const rebuilt = Buffer.concat(device.build(decoded));
      assert.deepEqual(rebuilt, raw);
    }
  });

  it('diffs slot change from user to keys', () => {
    const userSyx = fs.readFileSync(path.join(FIXTURES, 'custom-07-colour.syx'));
    const keysSyx = fs.readFileSync(path.join(FIXTURES, 'custom-08-keys.syx'));
    assert.deepEqual(device.diff(userSyx, keysSyx), ['slot: user -> keys']);
  });

  it('reports invalid custom layout fields', () => {
    assert.ok(device.validate({ custom: { slot: 'invalid' } }).length > 0);
    assert.ok(device.validate({ custom: { slot: 'user', name: 123 } }).length > 0);
  });
});
