# rig-ctl

Programs the controllers in a music rig from plain JSON layouts. A layout is validated, built into the device's own
data, diffed against what is on the device, and sent. It is written to be driven by Claude Code from plain English,
and works by hand too. The plan is in [docs/SPEC-rig-ctl.md](docs/SPEC-rig-ctl.md).

## Devices

| Device | Id | State |
|---|---|---|
| Akai MIDI Mix | `midimix` | All 57 controls decoded and hardware-proven: build, diff, send, listen. |
| Faderfox UC4 | `uc4` | Full dump decoded, round trip tested. Receive and send proven on macOS with an unchanged dump; a changed layout has not yet been read back from the device. |
| Novation Launchpad Mini [MK3] | `launchpad-mini-mk3` | Live Programmer mode: pages, colours, notes and CCs ([how](devices/launchpad-mini-mk3/docs/README.md)). Tested on macOS; Linux not yet. Custom modes not started. |
| Arturia BeatStep Pro | | Optional, not started. |

## Install

Needs Node (current LTS or later). There are no npm dependencies.

    git clone --recurse-submodules https://github.com/thegdyne/rig-ctl.git
    cd rig-ctl
    node --test

The UC4 module uses a submodule. In a clone made without it: `git submodule update --init`.

**Linux** uses `amidi` (from `alsa-utils`). The Launchpad's live mode also needs `python3-mido` and `python3-rtmidi`,
with `RIG_PYTHON=/usr/bin/python3`.

**macOS** needs Python with `mido` and `python-rtmidi`, best in a venv:

    python3 -m venv ~/.venvs/midi
    ~/.venvs/midi/bin/pip install mido python-rtmidi

`rig` runs `~/.venvs/midi/bin/python` by default. To use another interpreter, set `RIG_PYTHON` to its path.

## Use

    bin/rig devices                          which devices are connected
    bin/rig midimix build <layout.json>      write out/<layout>.syx
    bin/rig midimix diff dumps/midimix/current.syx out/<layout>.syx
    bin/rig midimix send out/<layout>.syx    also updates dumps/midimix/current.syx
    bin/rig midimix listen                   print what the device sends
    bin/rig launchpad-mini-mk3 live layouts/launchpad-mini-mk3/test.json

`bin/rig` with no arguments lists every command. Add `--host <ssh host>` to talk to a device on another Linux
machine. The UC4's commands differ a little: see [devices/uc4/docs](devices/uc4/docs/README.md).

`dumps/` records what is on the author's own devices. Replace it with yours before relying on a diff.

## Licence

[MIT](LICENSE).
