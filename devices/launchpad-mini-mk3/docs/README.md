# Launchpad Mini [MK3] under rig-ctl

Live Programmer mode, written from Novation's guide only (`vendor/README.md`). Custom mode upload/decode/diff is implemented.

    rig launchpad-mini-mk3 live layouts/launchpad-mini-mk3/test.json [--verbose]

MIDI goes out on a virtual port named `rig launchpad`; pick it as an input in the DAW. Ctrl-C releases held notes,
clears the LEDs and returns the Launchpad to Live mode. `--verbose` prints each message sent.

## Layout

    { "pages": [ { "name": "notes",
                   "pads": { "11": { "colour": 5, "action": { "note": 36, "channel": 10 } } },
                   "top":  [ { "colour": 21, "action": { "page": "notes" } } ],
                   "side": [ null, { "colour": { "pulse": 37 }, "action": { "cc": 20, "channel": 1 } } ],
                   "logo": { "colour": 3 } } ] }

- Pads are numbered row then column, row 1 at the bottom: `11` bottom left, `88` top right (guide p.10).
- `top` runs left to right, `side` top to bottom; `null` leaves a button dark.
- Colour: palette entry 0-127 (p.11), `{"rgb":[r,g,b]}` 0-127, `{"pulse":n}`, `{"flash":n,"alt":n}` (p.12, p.14).
- Action: `note` (on while held, `velocity` default 127), `cc` (`on` default 127 on press, `off` default 0 on
  release), or `page` (a page name, or number from 1).

`build` writes one LED message per page. It carries colours only, so `decode` gives a layout without actions.

## Ports and platforms

- The device has a DAW and a MIDI interface (p.6); only the MIDI one is used.
- Live mode runs `tools/midi-io.py stream` (mido and python-rtmidi) as a child process, on macOS over CoreMIDI and on
  Linux over ALSA. `amidi` is not used here: it cannot make a virtual port. Linux is untested.
- `--host` is not supported for `live`: run it on the machine the Launchpad is plugged into.

## Not stated by the guide

Seen on the hardware, macOS, 14 December 2026:

- Side buttons and top buttons 1 and 2 send CC 127 on press and 0 on release, on channel 1.
- Pads send Note On on channel 1, velocity 127 on press and 0 on release.

The driver reads any non-zero CC value as press and accepts any channel.

## Hardware check, macOS, 14 December 2026

With `test.json`: side buttons 1-5 sent CC 20-24 and page 2 pads sent their notes, all on channel 10 of
`rig launchpad`, each with its release. Top buttons 2 and 1 switched pages. A pad held across a page switch kept its
note on until it was let go. Ctrl-C's signal returned the device to Live mode. Not checked on hardware: pad notes 36 and
99 (the corners), and top buttons 3-8.

Quit Logic Pro, or anything else that drives the Launchpad, before `live`: it can take the device out of Programmer
mode. (Seen once: the Launchpad reported a switch to Session layout while Logic was starting.)

## Fixtures

`test/fixtures/guide-p14-led-example.syx` is the example message on p.14, typed from the guide. It is not a capture
from hardware: the device cannot send its LED state back.

## Custom Modes

Custom mode SysEx messages (`F0 00 20 29 02 0D 20 00 ...`) are parsed, validated, and built via `lib/custom-mode.js` and routed through `index.js` alongside live Programmer-mode layouts. Captured fixtures live in `test/fixtures/custom-*.syx` and are covered by `test/custom-mode.test.js`.

## Hardware check (2026-12-15)
- **Sent:** `layouts/launchpad-mini-mk3/custom-user.json` (`slot: "user"`, `name: "Rig Test User"`, pad 0 Note 60 / Ch 1 / colour 5, pad 1 Note 62 / Ch 2 / colour 21) built to SysEx and sent via `./bin/rig launchpad-mini-mk3 send`, recorded in `dumps/launchpad-mini-mk3/current.syx`.
- **Observed (hardware):** `rig launchpad-mini-mk3 listen` received `90 3C` (pad 0) and `91 3E` (pad 1) on the User slot.
- **Observed (Components):** Readback showed `Rig Test User`, pad 0 as C3 / Channel 1 / red, and pad 1 as D3 / Channel 2 / green. The final tail byte `0x43` was later identified as `hostLeds: true` (pads dark for host control); see below.

## Hardware check (2026-12-15, later)
- **Sent:** `layouts/launchpad-mini-mk3/custom-check-types.json` to the User slot.
- **Observed (listen):** pad 81 toggle sent `90 3C 7F` and `90 3C 00` on alternate presses; pad 82 CC trigger sent `B0 14 64` with no release; pad 83 sent `C1 05`; fader 7 sent CC 30 on channel 1, gliding to the pressed value.
- **Observed (device):** bipolar fader lit from the centre (4 pads at full value), in colour 45 (blue). All pads were dark.
- **Cause of dark pads:** footer byte 15 was `0x43`, copied from the factory User mode. The same three-pad layout stayed dark with `43` and lit red, green and yellow with `42`. Now `hostLeds`, default false.
- **Also seen:** a toggle left on keeps its note on; the factory Drums pad playing that note showed the Drums mode's on colour.

## Hardware check (2026-12-16)
- **CC LED behaviour:** Verified on hardware — CC momentary shows own colour at rest / `onColour` while held; CC toggle shows own colour when off / `onColour` when on; CC trigger and PC (pad 83, yellow/13) show own colour until first pressed, then stay `onColour`.
- **Logic Pro drums:** Built and sent `layouts/launchpad-mini-mk3/logic-drums.json` (4×4 GM notes 36–51 + 4 vertical faders CC 20–23, channel 10) to the `drums` slot; recorded in `dumps/launchpad-mini-mk3/current-drums.syx`. Tested in Logic Pro and works.
