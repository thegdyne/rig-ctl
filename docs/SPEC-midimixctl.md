# SPEC: midimixctl (Claude Code-driven MIDImix configuration)

Gareth, 2026-12-14. Tier: Medium (spec only). Same idea as `uc4ctl`: describe a layout in plain English, Claude writes a config, builds the SysEx, shows a diff, sends it on approval.

Format: `docs/FORMAT-midimix-sysex.md`. One message, 146 bytes, no checksum.

## What it is

    "Strips 1-4 drive Bitwig track remotes on channel 16, CC 20-31 for knobs.
     Mutes as notes 36-43, faders CC 7 on channels 1-8."
      -> Claude edits layouts/bitwig.json
      -> midimixctl build layouts/bitwig.json -> out/bitwig.syx
      -> midimixctl diff dumps/current.syx out/bitwig.syx
      -> you approve -> midimixctl send out/bitwig.syx

Not in v1: GUI, reading the preset back from the hardware, Bank L/R and Solo (not in the preset).

## Repo

    lib/midimix-sysex.js    encode, decode, validate
    bin/midimixctl          CLI (Node, no dependencies)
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
| `midimixctl build <layout.json> [-o out.syx]` | Validate, encode, write 146 bytes |
| `midimixctl decode <file.syx or .midimix>` | Print as layout JSON |
| `midimixctl diff <a> <b>` | `S3 mute: note 40 -> cc 40`. Exit 1 if different |
| `midimixctl check <file>` | Header, length 146, F7, all values in range |
| `midimixctl send <file> [--port] [--host synth]` | check, then `amidi -p <port> -s <file>`, over SSH with --host |
| `midimixctl ports [--host]` | List ports, highlight MIDI Mix |

Built files are valid .midimix files, so the Akai editor can open them.

## Tests

1. Round trip: decode then encode each fixture; bytes identical.
2. One edit: K1 channel 1 to 2 on base gives a-k1-ch2 exactly. Then Mute 1 to note gives b-m1-type, then Rec Arm 1 number 100 gives c-r1-num.
3. Addressing: every control maps to distinct bytes inside 7-144.
4. Validation: one failing fixture per config rule.

## Phases

1. Lib, CLI, tests 1-4 against the fixtures. No hardware.
2. Hardware: send from the synth box, check with a MIDI monitor that every control sends what the layout says.

## Done when

1. All fixtures round trip byte-identical.
2. Claude writes a layout from one sentence, builds it, and the diff names every changed control.
3. send loads it and a MIDI monitor shows every control matching the layout.
4. The Akai editor opens the built file and shows the same values.

## Open questions

1. Does the MIDImix accept the message straight from amidi, with no handshake from the editor?
2. Is the preset kept through a power cycle?
3. Can the preset be read back over MIDI?
