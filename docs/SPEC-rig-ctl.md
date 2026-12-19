# SPEC: rig-ctl (Claude Code programs every controller in the rig)

Gareth, 2026-12-14. Tier: Large (spec, phased rollout, CI). One suite replacing per-device repos.

## Goal

Every controller can be completely programmed from plain English through Claude Code: Claude reads the gear map, writes a layout, builds the device's data, shows a diff, sends on approval. Where a device can also be driven live (Launchpad), Claude writes that layout the same way.

| Device | Everything the device stores | Status |
|---|---|---|
| Faderfox UC4 | 18 setups x 8 groups, full 100,640-byte dump | Decoded, round-trip proven, uc4ctl exists in thegdyne/uc4-sysex-editor |
| Akai MIDImix | 57 controls: channel, CC/note, type. Bank L/R and Solo fixed (notes 25/26/27) | Decoded and hardware-proven 2026-12-14, devices/midimix (from midimix-ctl) |
| Launchpad Mini [MK3] | Custom modes (Novation Components), plus live Programmer mode | Programmer mode documented by Novation; Custom mode format to capture |
| Arturia BeatStep Pro (Steven's, optional) | Controller mode, scenes, globals | Only if Steven sends captures |

## Repo

    rig-ctl/
      gear-map.json            single source of truth: instruments, channels, CCs, notes
      lib/midi-io.js           ports, send, receive, listen; amidi on Linux, tools/midi-io.py on macOS; --host over ssh
      lib/device.js            the device module contract and loader
      bin/rig                  rig <device> <command> [args]
      devices/
        midimix/               from midimix-ctl (git subtree)
        uc4/                   adapter over thegdyne/uc4-sysex-editor lib/uc4-sysex.js (git dependency, not copied)
        launchpad-mini-mk3/
      layouts/<device>/        one JSON per layout
      dumps/<device>/          current.syx = what is on the device now
      tools/midi-io.py         macOS send/receive/listen (mido + python-rtmidi), MIGRATED from devices/midimix/tools/midi-send.py
      CLAUDE.md
      .github/workflows/ci.yml

## Device module contract

Every device exports the same interface. A new device is a new folder; nothing else changes.

| Export | Does |
|---|---|
| id, portMatch | Device name and port-name pattern |
| validate(layout) | Errors naming control and field; nothing clamped |
| build(layout, base?) | Layout to an array of SysEx messages ready to send |
| decode(messages or file bytes) | Layout JSON |
| diff(a, b) | Human lines, e.g. "S3 mute: note 40 -> cc 40" |
| check(messages) | Framing, length, checksums, ranges |
| request?() | Message asking the device for its state, if one exists |
| live? | Optional live driver (Launchpad) |

## CLI

| Command | Does |
|---|---|
| rig devices | List device modules and whether each is connected |
| rig patch list, diff <name>, load <name> [--force] [--yes] | Set up several devices from patches/<name>.json |
| rig <device> build <layout> [-o] | Validate, write the build |
| rig <device> decode <file> | Print layout JSON |
| rig <device> diff <a> <b> | Semantic diff, exit 1 if different |
| rig <device> check <file> | Validate a build or capture |
| rig <device> send <file> [--port] [--host] | Check, send, copy to dumps/<device>/current.syx |
| rig <device> receive [--host] | Request or wait for a dump, save it (where supported) |
| rig <device> listen [--host] | Print what the device sends |
| rig launchpad-mini-mk3 live <layout> [--host] | Run a live Programmer-mode layout |

Exit codes: 0 OK, 1 differences or check failure, 2 error.

## Gear map

gear-map.json holds what each target listens to: instrument, channel, named CCs and notes (e.g. drum-engine.slot1.cutoff = ch 10 CC 20). Layouts refer to targets by name or give raw values. build fails if two controls on one device send the same message unless the layout marks it intended.

## Launchpad Mini [MK3]

Live: Programmer mode, documented in Novation's Programmer's Reference. rig launchpad-mini-mk3 live <layout> switches to Programmer mode, lights pads, maps presses to MIDI out and page changes. Runs as a systemd user service on the synth box.

Custom modes: undocumented. Capture from Novation Components with MIDI Monitor spying on the upload, one change at a time, diff, decode, fixtures. Same method as the MIDImix.

## Rollout

1. Suite skeleton. lib/midi-io.js, lib/device.js, bin/rig, CI. devices/midimix behind the contract, all its tests green under rig midimix. midimixctl send/ports code moves into lib/midi-io.js. Hardware check: rig midimix send dumps/midimix/current.syx, rig midimix listen.
2. UC4 adapter over uc4-sysex-editor lib/uc4-sysex.js. uc4ctl tests green through rig uc4.
3. Gear map out of the uc4 CLAUDE.md into gear-map.json. Both devices build from names.
4. Launchpad live driver, first layout, systemd unit on the synth box.
5. Launchpad Custom modes: captures, decode, fixtures, build, send.
6. BeatStep Pro, optional.

Each phase ends with a hardware check, a commit and git push.

## Tests and CI

- Per device: round trip on every fixture, one-edit fixtures, addressing, validation.
- Contract conformance suite run against every module in devices/.
- Gear map: every name in layouts/ resolves; no unintended duplicate messages per device.
- CI: node --test on push, Node LTS, no dependencies.

## Done when

1. "Put the drum engine's slot 1-4 cutoff and resonance on the MIDImix knobs and the same on UC4 setup 5" produces two layouts and two diffs, and after approval both devices send what the diffs said.
2. The Launchpad runs a live layout on the synth box after boot, with no Mac involved.
3. A Launchpad Custom mode built by rig uploads and behaves as its layout says.
4. Adding a device touches only devices/<new>/ and its fixtures.

## Open questions

1. Does amidi reach the Launchpad's MIDI (second) port reliably on Linux for Programmer-mode LEDs?
2. Does Novation Components work over WebMIDI in Chrome on the Mac for captures?
3. UC4 open questions in uc4-sysex-editor SPEC-uc4ctl.md still apply.
