# Faderfox UC4 under rig-ctl

The dump format, setup configs and from-map live in `vendor/uc4-sysex-editor` (a submodule).
Read there: `docs/SPEC-uc4ctl.md`, `specs/UC4_JSON_SCHEMA.md`, and the control table in its `CLAUDE.md`.
After cloning: `git submodule update --init`.

## Files

- `layouts/uc4/NN-name.json`: one setup config per file; `rig uc4 build` applies them all.
- `layouts/uc4/from-map/*.json`: placement files for `rig uc4 from-map --layout`.
- `dumps/uc4/current.syx`: what is on the UC4.

Setup 17 (Time Looper), from the rig-ctl root:

    rig uc4 from-map ../time-looper/midi/midi-map.json --setup 17 --channel 16 \
      --include-tuning --layout layouts/uc4/from-map/time-looper.json --clear-rest

## Differences from uc4ctl

- `uc4ctl dump` is `rig uc4 decode`.
- The port is local unless `--host` is given (`uc4ctl` defaults to `synth@synth`).
- `send` also writes `dumps/uc4/current.syx`.

## Hardware

- Send or receive with the UC4 plugged straight into this machine (or the `--host` one), never through the Hapax.
- Receive: run `rig uc4 receive`, then start the dump from the UC4 menu (SndA). The UC4 may hold back the
  last bytes until the next send, so a second SndA can be needed.
- Send: put the UC4 in receive mode first (encoder 7 until rc00).

## Large sends on macOS

Files over 4096 bytes go through CoreMIDI `MIDISendSysex` (`tools/midi-io.py`), which paces them at MIDI wire
speed, about 32 s for a full dump, and reports completion. No manual chunking. Linux uses `amidi -s` as before.
