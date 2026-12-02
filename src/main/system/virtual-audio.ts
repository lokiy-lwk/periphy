// Virtual-audio (PC-side DSP) stub.
//
// Features such as a system-wide software EQ, software ChatMix (Game/Chat
// balance) and microphone noise reduction need audio to flow through code we
// control. On Windows that means either a virtual audio device driver (a
// kernel/user-mode audio driver that apps output to, which we re-render to the
// headset) or an Audio Processing Object (APO) registered on the headset
// endpoint. Neither can be shipped from an Electron app without a signed
// driver package, so these features are stubbed: their state is stored in
// profiles and exposed in the UI, but no audio is processed.
//
// See docs/virtual-audio.md for the integration plan.
import type { AudioFeatureStatus, EqState } from '../../shared/types';

const REASON = 'Requires a virtual audio driver or APO (not bundled). Settings are saved in the profile only.';

export const VIRTUAL_AUDIO_FEATURES: AudioFeatureStatus[] = [
  { id: 'softwareEq', label: 'Software EQ (per-endpoint, any headset)', state: 'stubbed', reason: REASON },
  { id: 'chatmix', label: 'Software ChatMix (Game / Chat balance)', state: 'stubbed', reason: `${REASON} The Arctis Nova 3X has no hardware ChatMix.` },
  { id: 'micNoiseReduction', label: 'Microphone noise reduction / noise gate', state: 'stubbed', reason: `${REASON} The Arctis Nova 3X has no onboard noise reduction.` },
  { id: 'micEq', label: 'Microphone EQ', state: 'stubbed', reason: REASON },
  { id: 'spatial', label: 'Virtual surround', state: 'stubbed', reason: REASON }
];

const softwareEq = new Map<string, EqState>();

/** Store a software EQ curve for an endpoint/device. Always "deferred": nothing is processed. */
export function setSoftwareEq(target: string, eq: EqState): { ok: true; deferred: true; note: string } {
  softwareEq.set(target, eq);
  return { ok: true, deferred: true, note: 'stubbed: software EQ needs a virtual audio driver' };
}

export function getSoftwareEq(target: string): EqState | undefined {
  return softwareEq.get(target);
}
