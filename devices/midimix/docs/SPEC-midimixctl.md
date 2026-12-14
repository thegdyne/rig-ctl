# SPEC: midimixctl (Claude Code-driven MIDImix configuration)

Gareth, 2026-12-14. Tier: Medium (spec only). Same idea as `uc4ctl`: describe a layout in plain English, Claude writes a config, builds the SysEx, shows a diff, sends it on approval.

Format: `docs/FORMAT-midimix-sysex.md`. One message, 146 bytes, no checksum.

> Now part of rig-ctl (docs/SPEC-rig-ctl.md). Where this document differs: `midimixctl <command>` is `rig midimix <command>`; `lib/midimix-ports.js` is `lib/midi-io.js`; `tools/midi-send.py` is `tools/midi-io.py`, run with `RIG_PYTHON`; layouts are in `layouts/midimix/`; `dumps/midimix/current.syx` is updated by `send`.

## What it is

    "Strips 1-4 drive Bitwig track remotes on channel 16, CC 20-31 for knobs.
     Mutes as notes 36-43, faders CC 7 on channels 1-8."
      -> Claude edits layouts/bitwig.json
      -> midimixctl build layouts/bitwig.json -> out/bitwig.syx   (command 0x64)
      -> midimixctl diff dumps/current.syx out/bitwig.syx
      -> you approve -> midimixctl send out/bitwig.syx

Not in v1: GUI, reading the preset back from the hardware. Bank L/R and Solo are not configurable (they always send notes 25/26/27).

## Repo

    lib/midimix-sysex.js    encode, decode, validate
    lib/midimix-ports.js    list ports, send
    bin/midimixctl          CLI (Node, no dependencies)
    tools/midi-send.py      macOS MIDI output (mido, python-rtmidi)
    layouts/                one JSON per layout
    dumps/                  current.syx = what is on the device
    out/                    build output (gitignored)
    test/fixtures/          the four .midimix files from 2026-12-14
    test/                   node:test

## Config format

A layout is complete: every control is listed, no base dump.

    {
      "label": "Bitwig",
      "strips": {
        "1": {
          "k1":    { "channel": 16, "cc": 20 },
          "k2":    { "channel": 16, "cc": 21 },
          "k3":    { "channel": 16, "cc": 22 },
          "fader": { "channel": 1,  "cc": 7 },
          "mute":  { "channel": 16, "type": "note", "number": 36 },
          "rec":   { "channel": 16, "type": "cc",   "number": 44 },
          "solo":  { "channel": 16, "type": "note", "number": 52 }
        }
      },
      "master": { "channel": 1, "cc": 72 }
    }

Rules:
1. Strips "1" to "8" all present, each with all seven controls, plus master. Missing control fails the build.
2. Channels 1-16 (written 0-15). cc and number 0-127. type is "note" or "cc" (written 00 / 01).
3. k1/k2/k3 are rows top to bottom. solo is what the mute button sends while Solo is held.
4. Unknown keys or out-of-range values fail with strip, control and field named. Nothing is clamped.
5. No shorthand or ranges. Claude writes each control out.
6. label is metadata only, not sent.

## CLI

| Command | Does |
|---|---|
| `midimixctl build <layout.json> [--file] [-o out]` | Validate, encode, write 146 bytes: command 0x64 to `out/<name>.syx`; with `--file`, 0x67 to `out/<name>.midimix` |
| `midimixctl decode <file.syx or .midimix>` | Print as layout JSON |
| `midimixctl diff <a> <b>` | `S3 mute: note 40 -> cc 40`. Ignores the command byte. Exit 1 if different |
| `midimixctl check <file>` | Header (command 0x64 or 0x67), length 146, F7, all values in range |
| `midimixctl send <file> [--port] [--host synth]` | check, set the command to 0x64, send |
| `midimixctl ports [--host]` | List ports, highlight MIDI Mix |

`decode`, `diff`, `check` and `send` accept both command bytes. `build --file` writes a .midimix the Akai editor can open.

Transport for `send` and `ports`:

- Linux: `amidi`.
- `--host`: `amidi` on that machine over SSH, from any platform.
- macOS: `tools/midi-send.py`, run with the Python in `MIDIMIX_PYTHON` (default `~/.venvs/midi/bin/python`; needs mido and python-rtmidi).

Without `--port`, `send` uses the single port named MIDI Mix.

## Tests

1. Round trip: decode then encode (command 0x67) each fixture; bytes identical.
2. One edit: K1 channel 1 to 2 on base gives a-k1-ch2 exactly. Then Mute 1 to note gives b-m1-type, then Rec Arm 1 number 100 gives c-r1-num.
3. Addressing: every control maps to distinct bytes inside 7-144.
4. Validation: one failing case per config rule.
5. Command byte: build writes 0x64, `--file` 0x67; decode, diff and check accept both; diff ignores it.
6. Send and ports against stand-ins for amidi, ssh and the Python sender; send forces 0x64. No hardware.

## Phases

1. Lib, CLI, tests 1-4 against the fixtures. No hardware.
2. Hardware: send and ports (tests 5-6); check with a MIDI monitor that every control sends what the layout says.

## Done when

1. All fixtures round trip byte-identical.
2. Claude writes a layout from one sentence, builds it, and the diff names every changed control.
3. send loads it and a MIDI monitor shows every control matching the layout.
4. The Akai editor opens a `build --file` file and shows the same values.

## Answered on hardware (2026-12-14)

- A raw 0x64 message is accepted with no handshake and takes effect immediately.
- The preset is kept through a power cycle.

## Open questions

1. Can the preset be read back over MIDI?
