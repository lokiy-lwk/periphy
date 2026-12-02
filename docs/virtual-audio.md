# Virtual audio features (stubbed)

Some features of the reference app run on the PC, not in the headset. They need audio to pass through
code we control, and Periphy does not ship that code yet. These features are **stubbed**:

| Feature | Where the state lives today | What is missing |
|---|---|---|
| Software EQ (any headset, e.g. the Kraken V3 Pro `softwareEq` setting) | profile JSON | a DSP stage on the endpoint |
| Software ChatMix (Game/Chat balance) | not exposed | two virtual render devices plus a mixer |
| Mic noise reduction / noise gate / mic EQ | not exposed | a capture-side DSP stage |
| Virtual surround | not exposed | an HRTF renderer |

The Arctis Nova 3X has **no hardware ChatMix and no onboard noise reduction** (eq-spec.md §5–6), so on that
headset these features can only ever be PC-side.

Code: `src/main/system/virtual-audio.ts` (feature list plus `setSoftwareEq()`, which stores the curve and
returns `{ deferred: true }`). IPC: `audio:features`.

## Integration options

1. **Audio Processing Object (APO)**: a COM DLL registered as an SFX/MFX/EFX on the headset endpoint
   (`HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render\{id}\FxProperties`).
   Per-endpoint processing with no extra devices. It needs admin rights to register, and signing for
   protected audio paths. An open-source example is Equalizer APO.
2. **Virtual audio driver**: a user-mode or kernel-mode driver (for example based on the Windows
   SysVAD sample) that creates "Game" and "Chat" render endpoints. A user-mode service captures them
   in WASAPI loopback, applies the EQ and ChatMix, and renders to the headset endpoint. It needs an
   EV-signed driver package and an installer.
3. **Per-app capture (Windows 10 2004+)**: `ActivateAudioInterfaceAsync` process loopback can capture
   one application's audio. This is enough for monitoring, but it cannot remove the original stream,
   so it does not work for EQ.

The recommended path is option 1 for EQ and mic processing, and option 2 only if ChatMix is required.
The renderer already has the full EQ model and the response math (`src/renderer/src/lib/eq-math.ts`,
RBJ cookbook at 48 kHz), so a DSP backend only needs the `EqState` the profile stores.
