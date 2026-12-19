# Note for phase 3: gear map

Moved here from uc4-sysex-editor's `CLAUDE.md`. It is the source for `gear-map.json` in phase 3, which does not
exist yet.

## Gear map

Read this before assigning any channel or CC. It is the only place this lives, and it lists only what is mapped today.
Anything not listed here is unassigned: ask Gareth before using it.

| Instrument | UC4 setup | Channel | Controls | Source |
|---|---|---|---|---|
| Bitwig (synth box) | 16 | 16 | G1 encoders CC 40-47, G2 encoders CC 48-55, absolute (CCAb). Polymer cutoff = CC 40, resonance = CC 41 | `layouts/uc4/16-bitwig.json`; Bitwig host mappings |
| Time Looper (plugin) | 17 | 16 | CCs from the map only (14-33, 63-106 today); placement in `layouts/uc4/from-map/time-looper.json` | thegdyne/time-looper `midi/midi-map.json` |
| Rumination Lab (sketches and new plugins) | 15 | 15 | Fixed CCs; the last digit is the position. Group 1: encoders 21-28, faders 51-58, greens 81-87, pushes 111-118. Group 2: encoders 41-48, faders 71-78, greens 101-107, pushes 91-98. Both: green 8 = 99 (FINE), fader 9 = 59 | `layouts/uc4/15-rumination-lab.json`; the plugins follow it, so don't change it for one plugin |

Setup 16 moved to CC 40-55 on 2026-12-12 so it no longer overlaps Time Looper, which listens on all channels:
any CC used by both would drive both, whichever UC4 setup is active. Keep CC 40-55 out of the Time Looper map,
and check any new assignment on channel 16 against both rows.

Regenerate setup 17 after a map or layout change with `rig uc4 from-map` (command in `devices/uc4/docs/README.md`),
then build and diff. from-map fails if the layout names an id that is not in the map, or misses one. `--clear-rest`
makes every other control in setup 17 inert: buttons OFF, encoders, faders and Fader 9 send CC 3 on channel 16
(CC 3 is in neither the map nor setup 16).

Only setup 17 is used with Time Looper. Setups 1-15 and 18 are not cleaned and may send CCs that Time Looper
reacts to (it listens on all channels); that is accepted. Do not rely on a host channel filter (Logic has none).
