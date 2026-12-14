'use strict';
// A live layout:
//
//   { "pages": [ { "name": "notes",
//                  "pads": { "11": { "colour": 5, "action": { "note": 36, "channel": 10 } } },
//                  "top":  [ ...8, left to right ], "side": [ ...8, top to bottom ],
//                  "logo": { ... } } ] }
//
// Pads are keyed by LED index, row then column, row 1 at the bottom (guide p.10). top,
// side and logo are optional; null leaves a button dark. Every control has a colour
// (lib/protocol.js) and optionally one action:
//
//   { "note": n, "channel": c, "velocity": v }      note on while held (velocity 127)
//   { "cc": n, "channel": c, "value": v, "off": o }  v (127) on press, o (0) on release
//   { "page": "name" or number from 1 }              switch page
const protocol = require('./protocol.js');

const isData = (value) => Number.isInteger(value) && value >= 0 && value <= 127;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const ACTION_KEYS = {
  note: ['note', 'channel', 'velocity'],
  cc: ['cc', 'channel', 'value', 'off'],
  page: ['page'],
};

/** The page an action points at, as an index into pages, or -1. */
function pageIndex(pages, target) {
  if (typeof target === 'number') return Number.isInteger(target) && pages[target - 1] ? target - 1 : -1;
  return pages.findIndex((page) => page?.name === target);
}

/** [index, control, where] for every control a page defines. */
function controls(page) {
  const list = Object.entries(page.pads ?? {}).map(([key, control]) => [
    Number(key),
    control,
    `pad ${key}`,
  ]);
  for (const [row, indices] of [['top', protocol.TOP], ['side', protocol.SIDE]]) {
    (page[row] ?? []).forEach((control, i) => {
      if (control !== null) list.push([indices[i], control, `${row} ${i + 1}`]);
    });
  }
  if (page.logo) list.push([protocol.LOGO, page.logo, 'logo']);
  return list;
}

function actionErrors(action, pages) {
  if (!isObject(action)) return ['must be an object'];
  const kinds = Object.keys(ACTION_KEYS).filter((kind) => action[kind] !== undefined);
  if (kinds.length !== 1) return ['needs exactly one of note, cc or page'];
  const [kind] = kinds;
  const errors = Object.keys(action)
    .filter((key) => !ACTION_KEYS[kind].includes(key))
    .map((key) => `${key}: not a field of a ${kind} action`);
  if (kind === 'page') {
    if (pageIndex(pages, action.page) < 0) errors.push(`page: no page ${JSON.stringify(action.page)}`);
    return errors;
  }
  if (!Number.isInteger(action.channel) || action.channel < 1 || action.channel > 16) {
    errors.push('channel: must be 1-16');
  }
  for (const key of ACTION_KEYS[kind]) {
    if (key === 'channel' || (action[key] === undefined && key !== kind)) continue;
    if (!isData(action[key])) errors.push(`${key}: must be 0-127`);
  }
  if (action.velocity === 0) errors.push('velocity: 0 would be a note off');
  return errors;
}

/** Errors naming page, control and field; empty means the layout is good. */
function validate(layout) {
  if (!isObject(layout) || !Array.isArray(layout.pages) || !layout.pages.length) {
    return ['layout needs "pages", a list with at least one page'];
  }
  const { pages } = layout;
  const errors = Object.keys(layout)
    .filter((key) => key !== 'pages')
    .map((key) => `${key}: not a field of a layout`);
  const names = new Set();
  pages.forEach((page, p) => {
    const at = `page ${p + 1}`;
    if (!isObject(page)) {
      errors.push(`${at}: must be an object`);
      return;
    }
    for (const key of Object.keys(page)) {
      if (!['name', 'pads', 'top', 'side', 'logo'].includes(key)) {
        errors.push(`${at}: ${key}: not a field of a page`);
      }
    }
    if (page.name !== undefined) {
      if (typeof page.name !== 'string') errors.push(`${at}: name: must be text`);
      else if (names.has(page.name)) errors.push(`${at}: name: "${page.name}" is used twice`);
      names.add(page.name);
    }
    if (page.pads !== undefined && !isObject(page.pads)) {
      errors.push(`${at}: pads: must be an object keyed 11-88`);
      return;
    }
    for (const key of Object.keys(page.pads ?? {})) {
      if (!protocol.PADS.map(String).includes(key)) errors.push(`${at}: pad ${key}: no such pad`);
    }
    for (const row of ['top', 'side']) {
      if (page[row] !== undefined && !(Array.isArray(page[row]) && page[row].length <= 8)) {
        errors.push(`${at}: ${row}: must be a list of up to 8 controls`);
        return;
      }
    }
    for (const [, control, where] of controls(page)) {
      const here = `${at} ${where}`;
      if (!isObject(control)) {
        errors.push(`${here}: must be an object`);
        continue;
      }
      for (const key of Object.keys(control)) {
        if (key !== 'colour' && key !== 'action') errors.push(`${here}: ${key}: not a field`);
      }
      const colour = protocol.colourError(control.colour);
      if (colour) errors.push(`${here}: colour: ${colour}`);
      if (control.action === undefined) continue;
      for (const error of actionErrors(control.action, pages)) {
        errors.push(`${here}: action: ${error}`);
      }
    }
  });
  return errors;
}

/** The colour of all 81 LEDs on a page, as [index, colour]; anything not set is off. */
function colours(page) {
  const set = new Map(controls(page).map(([index, control]) => [index, control.colour]));
  return protocol.LEDS.map((index) => [index, set.get(index) ?? 0]);
}

/** The layout that lights these pages. LED data carries colours only, never actions. */
function fromColours(pages) {
  return {
    pages: pages.map((pairs, p) => {
      const set = new Map(pairs);
      const control = (index) => {
        const colour = set.get(index) ?? 0;
        return colour === 0 ? null : { colour };
      };
      const page = { name: `page ${p + 1}`, pads: {} };
      for (const index of protocol.PADS) if (control(index)) page.pads[index] = control(index);
      page.top = protocol.TOP.map(control);
      page.side = protocol.SIDE.map(control);
      if (control(protocol.LOGO)) page.logo = control(protocol.LOGO);
      return page;
    }),
  };
}

module.exports = { validate, controls, colours, fromColours, pageIndex };
