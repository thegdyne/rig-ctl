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
| Rumination Lab (sketches and new plugins) | 15 | 15, 14, 12, 9 | Four slots of two groups, one plugin each. The CCs are the same in every slot and only the channel differs: groups 1 and 2 Bad Channel (ch 15), 3 and 4 Spectral Five (ch 14), 5 and 6 Sloth No More (ch 12), 7 and 8 Hold Music (ch 9). All four slots are taken: a fifth plugin needs another setup with the same scheme. The plugins hear every channel, so set each one's track to its slot's channel. Fixed CCs; the last digit is the position. First group: encoders 21-28, faders 51-58, greens 81-87, pushes 111-118. Second group: encoders 41-48, faders 71-78, greens 101-107, pushes 91-98. Both: green 8 = 99 (FINE), fader 9 = 59 | `layouts/uc4/15-rumination-lab.json`; the plugins follow it, so don't change the CCs for one plugin |
| ForeHead Looper (plugin) | 18 | 13 | Groups 1 and 2; the heads are on the MIDImix, also channel 13. Set the plugin to channel 13 (right-click the panel, MIDI Channel) | `layouts/uc4/18-forehead-looper.json`, `layouts/midimix/forehead-looper.json` |
| MelodyMKR (plugin) | 18 | 8 | Group 3: encoders 1-4 are CC 22-25 (Level, Delay, Reverb, Size), green 8 is 99 (FINE). The Launchpad sends its pads on the same channel. Set the plugin to channel 8 | `layouts/uc4/18-forehead-looper.json`, `layouts/launchpad-mini-mk3/undersong.json` |
| Rack (sketch) | 15, as it is | 6 on the MIDImix | MIDImix: a row of knobs is two boxes, four knobs each. Knobs CC 12-19; 29-31, 33-37; 39, 40, 49, 50, 60-63. Faders 1-4 (70, 79, 80, 88) the matrix's top row, 5-7 (89, 90, 108) the source into each effect. Mute 1-6 steps a box's switch (8-11, 20, 110), Solo + Mute 1-6 its next part (21-26), Rec 1-6 its red button (65-69, 119), Mute 7 and 8 Build or Play and the sound (27, 28), Rec 7 and 8 the movers' Outs (41, 42), master CC 7. UC4: any group pair of setup 15, all of it | `layouts/midimix/rack.json`; open-starter `sketch/rack.html`, HANDS |

Setup 16 moved to CC 40-55 on 2026-12-12 so it no longer overlaps Time Looper, which listens on all channels:
any CC used by both would drive both, whichever UC4 setup is active. Keep CC 40-55 out of the Time Looper map,
and check any new assignment on channel 16 against both rows.

Regenerate setup 17 after a map or layout change with `rig uc4 from-map` (command in `devices/uc4/docs/README.md`),
then build and diff. from-map fails if the layout names an id that is not in the map, or misses one. `--clear-rest`
makes every other control in setup 17 inert: buttons OFF, encoders, faders and Fader 9 send CC 3 on channel 16
(CC 3 is in neither the map nor setup 16).

Only setup 17 is used with Time Looper. Setups 1-15 and 18 are not cleaned and may send CCs that Time Looper
reacts to (it listens on all channels); that is accepted. Do not rely on a host channel filter (Logic has none).
