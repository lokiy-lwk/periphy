import { useCallback, useEffect, useState } from 'react';
import type { AppFeaturesConfig } from '../../../shared/app-features';
import { api } from '../api';

interface FeaturesApi {
  config: AppFeaturesConfig | null;
  set: (patch: Partial<AppFeaturesConfig>) => Promise<AppFeaturesConfig>;
  error: string | null;
  reload: () => void;
}

/** The app-feature configuration (features.json), live-updated. `set` merges one or more sections. */
export function useFeatures(): FeaturesApi {
  const [config, setConfig] = useState<AppFeaturesConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(() => {
    setError(null);
    void api.invoke('features:get')
      .then((c) => { setConfig(c); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    let alive = true;
    void api.invoke('features:get')
      .then((c) => { if (alive) setConfig(c); })
      .catch((e: Error) => { if (alive) setError(e.message); });
    const off = api.on('features:changed', (c) => { setConfig(c); setError(null); });
    return () => { alive = false; off(); };
  }, []);

  const set = async (patch: Partial<AppFeaturesConfig>) => {
    const next = await api.invoke('features:set', patch);
    setConfig(next);
    setError(null);
    return next;
  };
  return { config, set, error, reload };
}
