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
      assert.equal(typeof decoded.custom.pads, 'object');
      assert.equal(Array.isArray(decoded.custom.pads), false);
      for (const pad of Object.values(decoded.custom.pads)) {
        assert.notEqual(pad.type, 'empty');
        assert.equal(pad._meta, undefined);
      }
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
    assert.equal(ch1.custom.pads['81'].channel, 1);
    ch1.custom.pads['81'].channel = 'global';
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

  it('sparse layouts default unset pads to empty', () => {
    const built = device.build({
      custom: {
        slot: 'user',
        name: 'Rig Test User',
        hostLeds: true,
        pads: {
          81: { note: 60, channel: 1, colour: 5 },
          82: { note: 62, channel: 2, colour: 21 },
        },
      },
    });
    const decoded = device.decode(built[0]).custom;
    assert.deepEqual(Object.keys(decoded.pads), ['81', '82']);
    assert.equal(decoded.pads['81'].type, 'note');
    assert.equal(decoded.pads['81'].note, 60);
    assert.equal(decoded.pads['82'].type, 'note');
    assert.equal(decoded.pads['82'].note, 62);
  });

  it('rejects invalid sparse positions, unknown keys, and mismatched array pad indices', () => {
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Bad', pads: { 99: { note: 60 } } } }).length > 0);
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Bad', pads: { 81: { note: 60, chanel: 3 } } } }).some((e) => e.includes('chanel')));
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Bad', nmae: 'Y', pads: {} } }).some((e) => e.includes('nmae')));
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Bad', pads: {} }, pages: [] }).some((e) => e.includes('pages')));
    const arrPads = Array.from({ length: 64 }, (_, i) => ({ index: i, type: 'empty' }));
    arrPads[0].index = 5;
    assert.ok(device.validate({ custom: { slot: 'user', name: 'Bad', pads: arrPads } }).some((e) => e.includes('index')));
  });
});

require('node:test').test('custom mode: round-trips toggle, cc, pc, fader, and onColour fixtures', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const assert = require('node:assert/strict');
  const device = require('../index.js');
  const dir = path.join(__dirname, 'fixtures');
  const files = [
    'custom-11-toggle.syx',
    'custom-12-cc.syx',
    'custom-13-cc-values.syx',
    'custom-13b-cc-trigger.syx',
    'custom-14-pc.syx',
    'custom-15-vfader.syx',
    'custom-16-vfader-bipolar.syx',
    'custom-17-hfader.syx',
    'custom-18-on-colour.syx',
  ];
  for (const f of files) {
    const raw = fs.readFileSync(path.join(dir, f));
    const decoded = device.decode(raw);
    const [rebuilt] = device.build(decoded);
    assert.deepStrictEqual(rebuilt, raw, `round-trip mismatch on ${f}`);
  }
});

require('node:test').test('custom mode: sparse build supports cc, pc, toggle, faders, and onColour', () => {
  const assert = require('node:assert/strict');
  const device = require('../index.js');
  const layout = {
    custom: {
      slot: 'user',
      name: 'Rig Widgets',
      onColour: 5,
      faderOrientation: 'vertical',
      pads: {
        82: { type: 'note', mode: 'toggle', note: 60, channel: 1, colour: 5 },
        83: { type: 'cc', mode: 'momentary', cc: 20, on: 127, off: 0, channel: 1, colour: 21 },
        84: { type: 'cc', mode: 'toggle', cc: 21, on: 100, off: 10, channel: 2, colour: 45 },
        85: { type: 'cc', mode: 'trigger', cc: 22, on: 100, channel: 2, colour: 13 },
        86: { type: 'pc', program: 5, channel: 1, colour: 53 },
      },
      faders: [
        { index: 0, cc: 23, channel: 1, colour: 5, bipolar: true },
      ],
    },
  };
  assert.deepStrictEqual(device.validate(layout), []);
  const [syx] = device.build(layout);
  const decoded = device.decode(syx).custom;
  assert.equal(decoded.onColour, 5);
  assert.equal(decoded.faderOrientation, 'vertical');
  assert.equal(decoded.pads['81'], undefined); // covered by vertical fader 0
  assert.equal(decoded.pads['82'].mode, 'toggle');
  assert.equal(decoded.pads['83'].type, 'cc');
  assert.equal(decoded.pads['84'].mode, 'toggle');
  assert.equal(decoded.pads['85'].mode, 'trigger');
  assert.equal(decoded.pads['86'].type, 'pc');
  assert.deepStrictEqual(decoded.faders, [{ index: 0, cc: 23, channel: 1, colour: 5, bipolar: true }]);
});

require('node:test').test('custom mode: diff reports widget, fader, and onColour changes', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const assert = require('node:assert/strict');
  const device = require('../index.js');
  const dir = path.join(__dirname, 'fixtures');
  const vf = fs.readFileSync(path.join(dir, 'custom-15-vfader.syx'));
  const vfb = fs.readFileSync(path.join(dir, 'custom-16-vfader-bipolar.syx'));
  const hf = fs.readFileSync(path.join(dir, 'custom-17-hfader.syx'));
  const onCol = fs.readFileSync(path.join(dir, 'custom-18-on-colour.syx'));

  assert.deepStrictEqual(device.diff(vf, vfb), [
    'fader 0: cc 21 (unipolar, ch=1, colour=5) -> cc 21 (bipolar, ch=1, colour=5)',
  ]);
  assert.deepStrictEqual(device.diff(hf, onCol), [
    'onColour: 21 -> 5',
  ]);
});

require('node:test').test('custom mode: rejects non-empty pad under fader (sparse and array)', () => {
  const assert = require('node:assert/strict');
  const device = require('../index.js');
  const sparse = {
    custom: {
      slot: 'user',
      name: 'Overlap',
      faderOrientation: 'vertical',
      pads: { 81: { type: 'note', note: 60, channel: 1, colour: 5 } },
      faders: [{ index: 0, cc: 21, channel: 1, colour: 5, bipolar: false }],
    },
  };
  assert.ok(device.validate(sparse).some((e) => e.includes('covered by a fader')));

  const pads = Array.from({ length: 64 }, (_, i) => ({ index: i, type: 'empty' }));
  pads[0] = { index: 0, type: 'note', mode: 'momentary', note: 60, channel: 1, colour: 5 };
  const arr = {
    custom: {
      slot: 'user',
      name: 'Overlap',
      faderOrientation: 'vertical',
      pads,
      faders: [{ index: 0, cc: 21, channel: 1, colour: 5, bipolar: false }],
    },
  };
  assert.ok(device.validate(arr).some((e) => e.includes('covered by a fader')));
});

require('node:test').test('custom mode: rejects unexpected fader reserved/trailing bytes', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const assert = require('node:assert/strict');
  const device = require('../index.js');
  const raw = fs.readFileSync(path.join(__dirname, 'fixtures', 'custom-15-vfader.syx'));
  const faderStart = raw.indexOf(Buffer.from([0x48, 0x40, 0x02]));

  for (const [offset, badVal] of [[4, 0x05], [7, 0x01], [9, 0x40]]) {
    const mutated = Buffer.from(raw);
    mutated[faderStart + offset] = badVal;
    assert.throws(() => device.decode(mutated));
  }
});

require('node:test').test('custom mode: decode omits tail/footer and diff prints hostLeds', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const assert = require('node:assert/strict');
  const device = require('../index.js');
  const dir = path.join(__dirname, 'fixtures');
  const m10 = fs.readFileSync(path.join(dir, 'custom-10-host-leds.syx'));
  const m11 = fs.readFileSync(path.join(dir, 'custom-11-toggle.syx'));
  const dec = device.decode(m10).custom;
  assert.equal('tail' in dec, false);
  assert.equal('footer' in dec, false);
  assert.equal(dec.hostLeds, true);
  assert.deepStrictEqual(device.diff(m10, m11), [
    'pad 81: mode momentary -> toggle',
    'hostLeds: true -> false',
  ]);
});

require('node:test').test('custom mode: rejects duplicate notes, CCs, and PCs unless allowDuplicate is set', () => {
  const assert = require('node:assert/strict');
  const device = require('../index.js');

  const dupNote = {
    custom: {
      slot: 'user',
      name: 'Dup Note',
      pads: {
        81: { note: 60, channel: 1, colour: 5 },
        71: { note: 60, channel: 'global', colour: 21 },
      },
    },
  };
  assert.ok(device.validate(dupNote).some((e) => e.includes('duplicate note 60')));

  dupNote.custom.pads[71].allowDuplicate = true;
  assert.deepStrictEqual(device.validate(dupNote), []);

  const dupCC = {
    custom: {
      slot: 'user',
      name: 'Dup CC',
      faderOrientation: 'vertical',
      faders: [{ index: 7, cc: 20, channel: 1, colour: 45, bipolar: false }],
      pads: {
        81: { type: 'cc', mode: 'momentary', cc: 20, channel: 1, colour: 5 },
      },
    },
  };
  assert.ok(device.validate(dupCC).some((e) => e.includes('duplicate cc 20')));

  dupCC.custom.faders[0].allowDuplicate = true;
  assert.deepStrictEqual(device.validate(dupCC), []);

  const dupPC = {
    custom: {
      slot: 'user',
      name: 'Dup PC',
      pads: {
        81: { type: 'pc', program: 5, channel: 1, colour: 5 },
        82: { type: 'pc', program: 5, channel: 2, colour: 21 },
      },
    },
  };
  assert.ok(device.validate(dupPC).some((e) => e.includes('duplicate program 5')));
});

require('node:test').test('custom mode: check rejects multi-custom, mixed custom+LED, bad PC byte, and pad under fader', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const assert = require('node:assert/strict');
  const device = require('../index.js');
  const dir = path.join(__dirname, 'fixtures');
  const m10 = fs.readFileSync(path.join(dir, 'custom-10-host-leds.syx'));
  const m14 = fs.readFileSync(path.join(dir, 'custom-14-pc.syx'));
  const led = device.build({ pages: [{ pads: { 11: { colour: 5 } } }] })[0];

  // Two custom messages
  assert.ok(device.check(Buffer.concat([m10, m10])).some((e) => e.includes('single custom mode')));
  // Custom + LED mixed
  assert.ok(device.check(Buffer.concat([m10, led])).some((e) => e.includes('cannot mix')));

  // PC second program byte disagrees
  const badPC = Buffer.from(m14);
  const pcStart = badPC.indexOf(Buffer.from([0x49, 0x00, 0x03]));
  badPC[pcStart + 10] = 0x09;
  assert.ok(device.check(badPC).some((e) => e.includes('pc program bytes disagree')));

  // Non-empty pad under vertical fader 0
  const m15 = fs.readFileSync(path.join(dir, 'custom-15-vfader.syx'));
  const badFaderPad = Buffer.from(m15);
  // Replace empty pad 8 (pos 71, under vertical fader 0) with a 10-byte note record
  const pad8 = badFaderPad.indexOf(Buffer.from([0x40, 0x08]));
  const patched = Buffer.concat([
    badFaderPad.subarray(0, pad8),
    Buffer.from([0x48, 0x08, 0x01, 0x05, 0x00, 0x10, 0x00, 0x00, 0x00, 0x3c]),
    badFaderPad.subarray(pad8 + 2),
  ]);
  assert.ok(device.check(patched).some((e) => e.includes('covered by fader 0')));
});

require('node:test').test('custom mode: dumpName returns per-slot filename and null for LED sends', () => {
  const assert = require('node:assert/strict');
  const device = require('../index.js');

  for (const slot of ['drums', 'keys', 'user']) {
    const built = device.build({
      custom: { slot, name: `Test ${slot}`, pads: { 11: { note: 36, colour: 5 } } },
    })[0];
    assert.equal(device.dumpName(built), `current-${slot}.syx`);
  }

  const led = device.build({ pages: [{ pads: { 11: { colour: 5 } } }] })[0];
  assert.equal(device.dumpName(led), null);
});

require('node:test').test('custom mode: rejects off on cc trigger, equal on/off on cc toggle, and throws DeviceError', () => {
  const assert = require('node:assert/strict');
  const device = require('../index.js');
  const { DeviceError } = require('../../../lib/device');

  const badTrigger = {
    custom: {
      slot: 'user',
      name: 'Bad Trigger',
      pads: { 81: { type: 'cc', mode: 'trigger', cc: 20, on: 100, off: 5, channel: 1, colour: 5 } },
    },
  };
  assert.ok(device.validate(badTrigger).some((e) => e.includes('not allowed on cc trigger')));

  const badToggle = {
    custom: {
      slot: 'user',
      name: 'Bad Toggle',
      pads: { 81: { type: 'cc', mode: 'toggle', cc: 20, on: 64, off: 64, channel: 1, colour: 5 } },
    },
  };
  assert.ok(device.validate(badToggle).some((e) => e.includes('must differ')));

  const custom = device.build({ custom: { slot: 'user', name: 'A', pads: { 11: { note: 36, colour: 5 } } } })[0];
  const led = device.build({ pages: [{ pads: { 11: { colour: 5 } } }] })[0];
  assert.throws(() => device.diff(custom, led), DeviceError);
});

require('node:test').test('layouts: every launchpad-mini-mk3 layout validates, builds, and passes check', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const assert = require('node:assert/strict');
  const device = require('../index.js');

  const dir = path.resolve(__dirname, '../../../layouts/launchpad-mini-mk3');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  assert.ok(files.length > 0, 'expected at least one layout file');

  for (const file of files) {
    const layout = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    assert.deepStrictEqual(device.validate(layout), [], `${file} failed validate`);
    const msgs = device.build(layout);
    assert.ok(msgs.length > 0, `${file} built no messages`);
    assert.deepStrictEqual(device.check(Buffer.concat(msgs)), [], `${file} failed check`);
  }
});

require('node:test').test('custom mode: sparse rainbow layout matches hardware-verified built-19-rainbow.syx', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const assert = require('node:assert/strict');
  const device = require('../index.js');

  const layout = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../../../layouts/launchpad-mini-mk3/rainbow.json'), 'utf8')
  );
  const expected = fs.readFileSync(path.join(__dirname, 'fixtures/built-19-rainbow.syx'));
  assert.deepStrictEqual(Buffer.concat(device.build(layout)), expected);
});
