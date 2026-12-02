// Mounted for the whole app: keeps renderer audio capture in sync with the persisted config so the
// loop survives Settings being closed. Capture only starts when `ambient.audio.enabled` is set.
import { useEffect } from 'react';
import { useFeatures } from '../useFeatures';
import { audioSession, useAudioSession } from './audio-session';

export function AudioCaptureHost() {
  const { config } = useFeatures();
  const session = useAudioSession();
  useEffect(() => {
    if (config) audioSession.sync(config.ambient);
  }, [config?.ambient, session.active, session.starting]);
  return null;
}
