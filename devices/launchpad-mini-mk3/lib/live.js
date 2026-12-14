'use strict';
// The live driver: Programmer mode, pages, and pad presses to MIDI out. It knows nothing
// about ports; give it a way to send to the device and a way to send out.
const protocol = require('./protocol.js');
const { controls, colours, pageIndex, validate } = require('./layout.js');

/** The messages a note or CC action sends on press and on release. */
function messages(action) {
  const channel = action.channel - 1;
  if (action.note !== undefined) {
    return {
      press: Buffer.from([0x90 | channel, action.note, action.velocity ?? 127]),
      release: Buffer.from([0x80 | channel, action.note, 0]),
    };
  }
  return {
    press: Buffer.from([0xb0 | channel, action.cc, action.value ?? 127]),
    release: Buffer.from([0xb0 | channel, action.cc, action.off ?? 0]),
  };
}

/**
 * { start, handle(message), stop, atExit, page }. device(bytes) sends to the Launchpad,
 * out(bytes) sends to whatever is being played. atExit is what the device must get when
 * the session ends, however it ends.
 */
function createLive(layout, { device, out, onPage = () => {} }) {
  const errors = validate(layout);
  if (errors.length) throw new Error(errors.join('\n'));
  const { pages } = layout;
  // What each held control must send when let go, fixed at press time so that a page
  // switch in between cannot leave a note hanging.
  const held = new Map();
  let current = 0;
  let actions;

  function show(index) {
    current = index;
    actions = new Map(controls(pages[index]).map(([led, control]) => [led, control.action]));
    device(protocol.setLeds(colours(pages[index])));
    onPage(index, pages[index]);
  }

  return {
    atExit: [protocol.clear(), protocol.exitProgrammer()],
    get page() {
      return current;
    },
    start() {
      device(protocol.enterProgrammer());
      show(0);
    },
    handle(message) {
      const input = protocol.decodeInput(message);
      if (!input) return;
      const { index, down } = input;
      if (!down) {
        const release = held.get(index);
        if (release) out(release);
        held.delete(index);
        return;
      }
      const action = actions.get(index);
      if (!action || held.has(index)) return;
      if (action.page !== undefined) {
        show(pageIndex(pages, action.page));
        return;
      }
      const { press, release } = messages(action);
      out(press);
      held.set(index, release);
    },
    /** Releases anything still held. The caller then sends atExit. */
    stop() {
      for (const release of held.values()) out(release);
      held.clear();
    },
  };
}

module.exports = { createLive };
