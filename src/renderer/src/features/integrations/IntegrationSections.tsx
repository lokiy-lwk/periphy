// Both real transports, shared by Settings and the Integrations page.
import { useEffect, useState } from 'react';
import type { AppFeaturesConfig, IntegrationsStatus } from '../../../../shared/app-features';
import { api } from '../../api';
import { DiscordSection } from './DiscordSection';
import { HomeAssistantSection } from './HomeAssistantSection';
import { ObsSection } from './ObsSection';
import { WebhookSection } from './WebhookSection';

function useIntegrationStatus(provided: IntegrationsStatus | null | undefined): IntegrationsStatus | null {
  const [own, setOwn] = useState<IntegrationsStatus | null>(null);
  const external = provided !== undefined;
  useEffect(() => {
    if (external) return;
    let alive = true;
    const load = () => api.invoke('integrations:status').then((s) => { if (alive) setOwn(s); }).catch(() => { /* status is advisory */ });
    void load();
    const timer = setInterval(load, 3000);
    return () => { alive = false; clearInterval(timer); };
  }, [external]);
  return provided ?? own;
}

export function IntegrationSections({ config, set, status }: {
  config: AppFeaturesConfig;
  set: (patch: Partial<AppFeaturesConfig>) => Promise<AppFeaturesConfig>;
  status?: IntegrationsStatus | null;
}) {
  const live = useIntegrationStatus(status);
  const integrations = config.integrations;

  const updateObs = (patch: Partial<AppFeaturesConfig['integrations']['obs']>) => {
    void set({ integrations: { ...integrations, obs: { ...integrations.obs, ...patch } } });
  };
  const updateDiscord = (patch: Partial<AppFeaturesConfig['integrations']['discord']>) => {
    void set({ integrations: { ...integrations, discord: { ...integrations.discord, ...patch } } });
  };
  const updateWebhooks = (patch: Partial<AppFeaturesConfig['integrations']['webhooks']>) => {
    void set({ integrations: { ...integrations, webhooks: { ...integrations.webhooks, ...patch } } });
  };
  const updateHomeAssistant = (patch: Partial<AppFeaturesConfig['integrations']['homeAssistant']>) => {
    void set({ integrations: { ...integrations, homeAssistant: { ...integrations.homeAssistant, ...patch } } });
  };
  const bridge = live?.bridge;
  const webhookStatus = bridge?.webhooks ?? {
    enabled: integrations.webhooks.enabled, endpoints: integrations.webhooks.endpoints.length,
    state: 'off' as const, lastDeliveryAt: null, lastError: null, delivered: 0, failed: 0
  };
  const homeAssistantStatus = bridge?.homeAssistant ?? {
    enabled: integrations.homeAssistant.enabled, state: 'off' as const,
    lastPublishAt: null, lastError: null, published: 0, failed: 0
  };

  return (
    <>
      <ObsSection obs={integrations.obs} status={live?.obs ?? { enabled: false, state: 'off' }} onChange={updateObs} />
      <DiscordSection discord={integrations.discord} status={live?.discord ?? { enabled: false, state: 'off' }} onChange={updateDiscord} />
      <WebhookSection webhooks={integrations.webhooks} status={webhookStatus} onChange={updateWebhooks} />
      <HomeAssistantSection homeAssistant={integrations.homeAssistant} status={homeAssistantStatus} onChange={updateHomeAssistant} />
    </>
  );
}
