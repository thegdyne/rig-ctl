# Launchpad Mini MK3 Custom Mode SysEx Format

Captured from Novation Components via WebMIDI on 2026-12-15 (`novation.txt`).

## Frame layout

| Offset | Bytes | Meaning | Status |
|---|---|---|---|
| 0..5 | `f0 00 20 29 02 0d` | Novation Launchpad Mini MK3 SysEx header | Confirmed (01-08) |
| 6..7 | `20 00` | Custom mode prefix | Confirmed (01-08) |
| 8..9 | `45 40` (upload), `40 40` (get out), `10 40` (get in) | Command / direction tag | Confirmed (01-08) |
| 10 | `04` = User (slot 3), `05` = Keys (slot 2) | Target slot byte on uploads | Confirmed (02-07 vs 08-slot) |
| 11 | `20` | Section marker before name length | Confirmed (01-08) |
| 12 | `N` (uint7) | ASCII name byte length (`0x15` = 21, `0x10` = 16) | Confirmed (02-drums, 04-user, 05-note) |
| 13..13+N-1 | ASCII bytes | Mode name (may be truncated by Components) | Confirmed (02-drums, 04-user, 05-note) |
| after name | 10 bytes x 64 pads | Pad configuration records (`00`..`3f`) | Confirmed (02, 04-08) |
| tail | trailing bytes + `f7` | Footer / global settings + SysEx end | Assumed (exact footer split) |

## Pad record layout (10 bytes, stride 10)

| Record offset | Observed values | Meaning | Status |
|---|---|---|---|
| +0..+1 | e.g. `00 48` / `40 48` | Record header / type flags | Confirmed (02, 04-08) |
| +2 | `00`..`3f` | Pad index (64 pads) | Confirmed (02, 04-08) |
| +3 | `01` | Pad active / note mode flag | Confirmed (02, 04-08) |
| +4 | `00` -> `01` (04->05), `6c` (07) | Note / colour byte (verify exact UI edit) | Partially confirmed (05-note, 07-colour) |
| +5 | `00` | Secondary note/behaviour byte | Assumed |
| +6 | `10` -> `11` (05->06) | MIDI channel (`0x10` = Global, `0x11` = ch 2 / 1-based) | Confirmed (05-note vs 06-chan) |
| +7..+9 | `00 00 00` (or `15 10 48` in 02-drums) | Colour / velocity / LED fields | Partially confirmed (02-drums, 07-colour) |
