# Launchpad Mini MK3 Custom Mode SysEx Format

Derived from Novation Components WebMIDI captures saved in `test/fixtures/custom-*.syx`.

## Frame layout

| Offset | Bytes | Meaning | Evidence |
|---|---|---|---|
| 0..5 | `f0 00 20 29 02 0d` | Novation Launchpad Mini MK3 SysEx header | All fixtures (`02`, `04`–`09`) |
| 6..7 | `20 00` | Custom mode prefix | All fixtures (`02`, `04`–`09`) |
| 8..9 | `45 40` | Custom mode upload command | All fixtures (`02`, `04`–`09`) |
| 10 | `04` = drums (slot 1), `05` = keys (slot 2), `06` = user (slot 3) | Target custom mode slot | `02`/`04`–`07` (`04`), `08` (`05`), `09` (`06`) |
| 11 | `20` | Marker before name length | All fixtures |
| 12 | `N` (uint7) | ASCII name length (`0x15` = 21, `0x10` = 16) | `02`/`04` (`0x15`), `05`–`09` (`0x10`) |
| 13..13+N-1 | ASCII bytes | Mode name | All fixtures |
| +0..+2 | `21 01 00` | 3-byte preamble before pad records | All fixtures |
| next 640B | 64 × 10 bytes | Pad records (`00`..`3f`, top-left to bottom-right) | All fixtures |
| tail | 33 bytes + `f7` | Trailing global/footer bytes + SysEx end | Unknown structure (preserved verbatim) |

## Pad record layout (10 bytes, stride 10)

| Record offset | Observed values | Meaning | Evidence |
|---|---|---|---|
| +0 | `48` | Record marker | All 64 pads in all fixtures |
| +1 | `00`..`3f` | Pad index (0..63, left-to-right, top-to-bottom) | All fixtures |
| +2 | `01` | Active / note pad flag | All fixtures |
| +3 | `00`..`7f` | Colour palette index (`00` → `6c` in `07`; 4 quadrants `38/10/0d/28` in `02`) | `02`, `06` → `07` |
| +4 | `00` | Reserved (rejected if non-zero) | All fixtures |
| +5 | `10`..`1f` | MIDI channel (`0x10 + (ch - 1)`) | `05` (`10`), `06` (`11`), `09` (`10`) |
| +6 | `40` or `00` | Global flag (`40` = Global, `00` = explicit channel) | `05` (`40`), `06` (`00`), `09` (`00`) |
| +7..+8 | `00 00` | Reserved (rejected if non-zero) | All fixtures |
| +9 | `00`..`7f` | MIDI note number (`40` → `41` in `04` → `05`) | `04` → `05` |

## Fixture slot note
- `custom-04-user.syx` through `custom-07-colour.syx` were captured while uploading to slot 1 (`0x04` = `drums`), so they decode as `slot: "drums"`. Filenames are kept as captured.
