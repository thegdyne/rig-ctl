# MIDImix preset SysEx format

Decoded 2026-12-14 from MIDImix Editor `.midimix` saves (Mac) and verified on hardware. The `.midimix` file is a raw SysEx message, 146 bytes; the message that writes the device differs from it only in byte 4.

## Frame

| Offset | Bytes | Meaning |
|---|---|---|
| 0 | `F0` | SysEx start |
| 1 | `47` | Akai |
| 2 | `00` | Device ID |
| 3 | `31` | Model: MIDImix |
| 4 | `64` or `67` | Command: `64` write to device, `67` saved `.midimix` file |
| 5-6 | `01 0A` | Data length, 7-bit MSB/LSB = 138 |
| 7-144 | 138 bytes | Data |
| 145 | `F7` | SysEx end |

No checksum.

## Writing to the device

- MIDImix Editor sends command `64`.
- A raw `64` message needs no handshake. It takes effect immediately and survives a power cycle.

## Data

| Offset | Count x size | Controls | Fields |
|---|---|---|---|
| 7-54 | 24 x 2 | Knobs, strip-major: strip 1 row 1, row 2, row 3, strip 2 row 1, ... | channel, cc |
| 55-72 | 9 x 2 | Faders 1-8, then master | channel, cc |
| 73-96 | 8 x 3 | Mute 1-8 | channel, type, number |
| 97-120 | 8 x 3 | Rec arm 1-8 | channel, type, number |
| 121-144 | 8 x 3 | Solo-shifted mute 1-8 | channel, type, number |

- Channel is 0-based (`00` = channel 1). Confirmed: K1 channel 1 to 2 changed offset 7 `00` to `01`.
- Type: `01` = CC, `00` = note. Confirmed: Mute 1 CC to NT changed offset 74 `01` to `00`.
- Rec arm block confirmed: Rec Arm 1 number 56 to 100 changed offset 99 `38` to `64`.
- Every control is verified on hardware, including the Solo-shifted mutes.
- Bank L, Bank R and Solo are not in the data and are not configurable. They send notes 25, 26 and 27 respectively, on channel 1 with the base preset (checked with rig midimix listen).

## Fixtures

Editor saves (command `67`). Cumulative edits from base, each adds one change:
- `base.midimix`: knobs CC 16-39 (row 1 16-23, row 2 24-31, row 3 32-39), faders CC 64-71, master 72, mute 40-47, rec 56-63, solo 48-55, all CC, channel 1
- `a-k1-ch2.midimix`: + K1 channel 2 (offset 7)
- `b-m1-type.midimix`: + Mute 1 note (offset 74)
- `c-r1-num.midimix`: + Rec Arm 1 number 100 (offset 99)

## Still to confirm

1. Whether the preset can be read back from the hardware, and the request message.
