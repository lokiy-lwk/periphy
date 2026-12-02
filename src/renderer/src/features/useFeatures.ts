import { useEffect, useState } from 'react';
import type { AppFeaturesConfig } from '../../../shared/app-features';
import { api } from '../api';

/** The app-feature configuration (features.json), live-updated. `set` merges one or more sections. */
export function useFeatures(): { config: AppFeaturesConfig | null; set: (patch: Partial<AppFeaturesConfig>) => Promise<AppFeaturesConfig> } {
  const [config, setConfig] = useState<AppFeaturesConfig | null>(null);
  useEffect(() => {
    let alive = true;
    void api.invoke('features:get').then((c) => { if (alive) setConfig(c); });
    const off = api.on('features:changed', (c) => setConfig(c));
    return () => { alive = false; off(); };
  }, []);
  const set = async (patch: Partial<AppFeaturesConfig>) => {
    const next = await api.invoke('features:set', patch);
    setConfig(next);
    return next;
  };
  return { config, set };
}
