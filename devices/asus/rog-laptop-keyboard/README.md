# ASUS ROG laptop keyboard (Aura): 0b05:1866, 0b05:1869, 0b05:19b6

Support level: **experimental**. Nothing here is confirmed on real hardware. Every command is marked inferred.
Protocol and code from [G-Helper](https://github.com/seerge/g-helper) (GPL-3.0).

## What works (inferred)

- Whole-keyboard effects: static, breathing (two colours), colour cycle, off (black), speed slow/normal/fast.
- Brightness scales the colour. No per-key lighting, no hardware brightness level.

## Evidence

| Setting | Bytes (OUTPUT report 0x5D, 17 bytes) | Source | Confirmed |
|---|---|---|---|
| Init (once) | `5D B9`; `5D "ASUS Tech.Inc."`; `5D 05 20 31 00 20` | G-Helper AuraProbe | no |
| Effect | `5D B3 00 <mode> r g b <speed> 00 <flag> r2 g2 b2` (mode 0/1/2, speed E1/EB/F5, flag FF if black, 01 if breathing) | G-Helper Aura.cs | no |
| Apply | `5D B4` | G-Helper | no |
| Set | `5D B5 00 00 00` | G-Helper | no |

G-Helper uses `HidStream.Write` (output report), not `SetFeature`, for report `0x5D`. Writing it as a feature
report is what produced "could not send feature report". The driver pads frames to 17 bytes and retries at
65 bytes if the device rejects the short frame.

## Unknown

- Usage page: G-Helper selects by report id only. `0xFF31` is assumed from how ASUS laptops expose the Aura collection.
- Feature report length (64 assumed). Use `npm run probe -- --vid 0x0b05 --pid 0x19b6` to check.
- Other G-Helper ids (e.g. 0x1854, 0x1a30) probably share the protocol but are not listed until someone tests them.
