# Launchpad Mini [MK3] Custom Mode SysEx Format

Verified against hardware captures `test/fixtures/custom-02-drums.syx` through `custom-18-on-colour.syx`.

## Frame Layout

```
0..7:       f0 00 20 29 02 0d 20 00
8..9:       45 40
10:         slot (0x04 = drums, 0x05 = keys, 0x06 = user)
11:         0x20
12:         name length (uint7)
13..13+N-1: ASCII mode name
+0..+2:     preamble 21 01 00
64 pads:    variable-length records for pad index 0x00..0x3f (top-left to bottom-right)
8 faders:   variable-length records for fader index 0x40..0x47
16B footer: key-value mode settings
end:        f7
```

## Variable-Length Records

Each record starts with `0x40 + payloadLen`, followed by `<index>`:

| Type | Len | Bytes |
|---|---|---|
| Empty pad / fader | 2B | `40 <idx>` |
| MIDI Note | 10B | `48 <idx> 01 <colour> 00 <mode\|ch> <chanFlag> 00 00 <note>` |
| CC Button | 11B | `49 <idx> 02 <colour> 00 <mode\|ch> <chanFlag> 00 <cc> <on> <off>` |
| Program Change | 11B | `49 <idx> 03 <colour> 00 <0x20\|ch> <chanFlag> 00 00 <pc> <pc>` |
| Fader (`0x40..0x47`) | 10B | `48 <0x40+i> 02 <colour> 00 <ch> <chanFlag\|0x08\|bipolar> 00 <cc> 7f` |

* **Channel:** `chanFlag` bit 6 (`0x40`) = global channel (`ch = 0`); clear (`0x00`) = explicit channel `1..16` (`ch = channel - 1`).
* **Pad mode (`mode` high nibble):**
  * Note: `0x10` = Momentary, `0x30` = Toggle.
  * CC: `0x00` = Momentary, `0x20` = Toggle (or Trigger when `off === on`).
  * Program Change: `0x20`.
* **Faders:** `chanFlag` bit 3 (`0x08`) is always set; bit 0 (`0x01`) = Bipolar (`0` = Unipolar). The 8 pads covered by a fader are emitted as empty `40 <idx>` records. Vertical index `0..7` = columns 1–8; horizontal index `0..7` = rows 8–1 (`0x47` = bottom row 1).

## 16-Byte Footer

```
00 <onColour> 01 <onColour> 02 00 06 00 07 00 08 00 05 <faderOrientation> 04 <42|43>
```

* `00` / `01`: On colour (`0x15` = green, `0x05` = red).
* `05`: Fader orientation (`0x00` = horizontal, `0x01` = vertical).
* `04`: `0x42`, bit 0 = host LEDs (`hostLeds`). `0x43` (factory User mode) leaves the pads dark for a DAW to light; `0x42` lights each pad in its own colour. Hardware check 2026-12-15: the same layout was dark with `43` and lit with `42`.

## LED behaviour (hardware checks 2026-12-15 / 2026-12-16)
- Note pads show their own colour at rest and `onColour` while pressed or toggled on. Every pad with the same note lights with them, including notes held from another mode.
- CC momentary pads show their own colour at rest and `onColour` while held.
- CC toggle pads show their own colour when off and `onColour` when toggled on.
- CC trigger pads show their own colour until first pressed, then stay `onColour`.
- PC pads show `onColour` at rest and when pressed.
- `hostLeds: true` (footer byte 15 bit 0) leaves all pads dark for the host to light.

## Fixture note
- `test/fixtures/custom-10-host-leds.syx` is a `rig` build (not a Components capture), kept to cover `hostLeds: true`.
