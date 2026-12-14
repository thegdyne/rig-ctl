'use strict';
// Runs against every module in devices/. Each needs captures in test/fixtures.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const devices = require('../lib/device.js');

const ids = devices.ids();

test('there is at least one device', () => assert.ok(ids.length));

for (const id of ids) {
  const fixtures = path.join(__dirname, '..', 'devices', id, 'test', 'fixtures');
  const captures = () => fs.readdirSync(fixtures).map((f) => fs.readFileSync(path.join(fixtures, f)));

  test(`${id}: exports the contract`, () => {
    assert.deepEqual(devices.contractErrors(devices.load(id), id), []);
  });

  test(`${id}: fixtures check, decode, validate and build back`, () => {
    const device = devices.load(id);
    assert.ok(captures().length, 'no fixtures');
    for (const bytes of captures()) {
      assert.deepEqual(device.check(bytes), []);
      const layout = device.decode(bytes);
      assert.deepEqual(device.validate(layout), []);
      const messages = device.build(layout);
      assert.ok(Array.isArray(messages) && messages.length);
      for (const message of messages) {
        assert.ok(Buffer.isBuffer(message));
        assert.equal(message[0], 0xf0);
        assert.equal(message.at(-1), 0xf7);
      }
      // Messages and file bytes are both accepted.
      assert.deepEqual(device.check(messages), []);
      assert.deepEqual(device.decode(messages), layout);
      assert.deepEqual(device.diff(bytes, messages), []);
    }
  });

  test(`${id}: bad input is reported, not built`, () => {
    const device = devices.load(id);
    assert.ok(device.validate({}).length);
    assert.throws(() => device.build({}));
    assert.ok(device.check(Buffer.from([0xf0, 0xf7])).length);
  });
}

test('loader: unknown and non-conforming devices are refused', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-devices-'));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.mkdirSync(path.join(root, 'broken'));
  fs.writeFileSync(path.join(root, 'broken', 'index.js'), "exports.id = 'other';\n");

  assert.throws(() => devices.load('absent', root), /unknown device "absent"/);
  assert.throws(() => devices.load('../lib', root), /unknown device/);
  assert.throws(() => devices.load('broken', root), /id must be "broken".*build must be a function/);
});
