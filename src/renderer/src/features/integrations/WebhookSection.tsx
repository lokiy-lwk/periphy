// Outbound webhooks: one receiver per row, event selection, signed test delivery.
// Validation mirrors src/main/features/integrations/webhooks.ts; the main process sanitises again.
import { useState } from 'react';
import type {
  BridgeEventType, IntegrationsWebhookEndpoint, IntegrationsWebhookStatus, IntegrationsWebhooksConfig
} from '../../../../shared/app-features';
import { api } from '../../api';
import { Badge, Callout, Section, Select, Switch } from '../../components/ui';
import { Row } from '../../components/SettingControl';
import { MAX_WEBHOOK_ENDPOINTS, validateWebhookUrl, type WebhookUrlError } from '../../lib/integration-form';
import { fmtTime, t, type MsgKey } from '../../i18n';
import { CommitText, PasswordField } from './fields';

const EVENTS: BridgeEventType[] = ['device', 'profile', 'lighting', 'mic', 'battery', 'feature'];

function urlError(raw: string): MsgKey | null {
  const error: WebhookUrlError | null = validateWebhookUrl(raw);
  if (error === 'empty') return 'int.err.urlEmpty';
  if (error === 'invalid') return 'int.urlInvalid';
  if (error === 'protocol') return 'int.webhookHttps';
  if (error === 'credentials') return 'int.urlCredentials';
  if (error === 'toolong') return 'int.err.urlLong';
  return null;
}

function stateKind(state: IntegrationsWebhookStatus['state']): 'ok' | 'warn' | 'neutral' | 'danger' {
  if (state === 'ready') return 'ok';
  if (state === 'error') return 'danger';
  if (state === 'idle') return 'warn';
  return 'neutral';
}

function EndpointRow({ endpoint, onChange, onRemove }: {
  endpoint: IntegrationsWebhookEndpoint;
  onChange: (patch: Partial<IntegrationsWebhookEndpoint>) => void;
  onRemove: () => void;
}) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const toggleEvent = (event: BridgeEventType, checked: boolean) => {
    const events = checked
      ? [...endpoint.events, event]
      : endpoint.events.filter((e) => e !== event);
    onChange({ events });
  };

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const r = await api.invoke('integrations:testWebhook', endpoint.id);
      setResult({ ok: r.ok, text: r.message });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="webhook-row">
      <div className="webhook-head">
        <span className="ctl-label">{endpoint.name || t('int.webhookUntitled')}</span>
        <div className="ui-inline">
          <Switch label={t('int.webhookEndpointEnabled')} checked={endpoint.enabled} onChange={(enabled) => onChange({ enabled })} />
          <button type="button" className="btn small" disabled={testing || !endpoint.url} onClick={() => void test()}>
            {testing ? t('int.testing') : t('int.test')}
          </button>
          <button type="button" className="btn small ghost" onClick={onRemove}>{t('common.remove')}</button>
        </div>
      </div>

      <div className="ui-grid ui-grid-pad">
        <CommitText
          label={t('int.webhookName')}
          value={endpoint.name}
          onCommit={(name) => onChange({ name })}
          placeholder="Stream deck"
          hint={t('int.webhookNameDesc')}
          maxLength={40}
        />
        <CommitText
          label={t('int.webhookUrl')}
          value={endpoint.url}
          onCommit={(url) => onChange({ url })}
          validate={urlError}
          placeholder="https://example.com/periphy"
          hint={t('int.webhookUrlDesc')}
          mono
          maxLength={512}
          type="url"
        />
      </div>

      <PasswordField
        label={t('int.webhookSecret')}
        value={endpoint.secret}
        onCommit={(secret) => onChange({ secret })}
        placeholder={t('int.webhookSecretPlaceholder')}
        hint={t('int.webhookSecretDesc')}
        maxLength={128}
      />

      <fieldset className="webhook-events">
        <legend className="field-label">{t('int.webhookEvents')}</legend>
        <div className="webhook-event-grid">
          {EVENTS.map((event) => (
            <label key={event} className="webhook-event">
              <input
                type="checkbox"
                checked={endpoint.events.includes(event)}
                onChange={(e) => toggleEvent(event, e.target.checked)}
              />
              <span>{t(`int.webhookEvent.${event}` as MsgKey)}</span>
            </label>
          ))}
        </div>
        <span className="field-hint">{t('int.webhookEventsDesc')}</span>
      </fieldset>

      {result && (
        <p className={result.ok ? 'field-hint ok' : 'field-hint err'} role={result.ok ? undefined : 'alert'}>
          {result.ok ? t('int.testOk') : t('int.testFailed')} — {result.text}
        </p>
      )}
    </div>
  );
}

export function WebhookSection({ webhooks, status, onChange }: {
  webhooks: IntegrationsWebhooksConfig;
  status: IntegrationsWebhookStatus;
  onChange: (patch: Partial<IntegrationsWebhooksConfig>) => void;
}) {
  const addEndpoint = () => {
    const id = `wh-${Math.random().toString(36).slice(2, 10)}`;
    onChange({
      endpoints: [...webhooks.endpoints, {
        id, name: '', url: '', enabled: true, secret: '',
        events: ['device', 'profile', 'lighting', 'mic', 'battery']
      }]
    });
  };
  const updateEndpoint = (id: string, patch: Partial<IntegrationsWebhookEndpoint>) => {
    onChange({ endpoints: webhooks.endpoints.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
  };
  const removeEndpoint = (id: string) => {
    onChange({ endpoints: webhooks.endpoints.filter((e) => e.id !== id) });
  };

  return (
    <Section
      icon="upload"
      title={t('int.webhooks')}
      lead={t('int.webhooksLead')}
      aside={<Badge kind={stateKind(status.state)}>{t(`int.state.${status.state}` as 'int.state.off')}</Badge>}
    >
      <Row icon="upload" label={t('int.webhooksEnable')} desc={t('int.webhooksEnableDesc')}>
        <Switch label={t('int.webhooksEnable')} checked={webhooks.enabled} onChange={(enabled) => onChange({ enabled })} />
      </Row>

      {status.lastDeliveryAt !== null && (
        <p className="row-desc">{t('int.webhookLast', { time: fmtTime(status.lastDeliveryAt) })}</p>
      )}
      {status.lastError && <Callout tone="danger">{status.lastError}</Callout>}

      <div className="ui-grid ui-grid-pad">
        <Row label={t('int.webhookAttempts')} desc={t('int.webhookAttemptsDesc')}>
          <Select
            label={t('int.webhookAttempts')} hideLabel value={webhooks.attempts}
            options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))}
            onChange={(attempts) => onChange({ attempts })}
          />
        </Row>
        <Row label={t('int.webhookTimeout')} desc={t('int.webhookTimeoutDesc')}>
          <Select
            label={t('int.webhookTimeout')} hideLabel value={webhooks.timeoutMs}
            options={[2000, 5000, 10000, 15000].map((ms) => ({ value: ms, label: `${ms / 1000} s` }))}
            onChange={(timeoutMs) => onChange({ timeoutMs })}
          />
        </Row>
      </div>

      {webhooks.endpoints.length === 0 && <p className="row-desc">{t('int.webhookEmpty')}</p>}
      {webhooks.endpoints.map((endpoint) => (
        <EndpointRow
          key={endpoint.id}
          endpoint={endpoint}
          onChange={(patch) => updateEndpoint(endpoint.id, patch)}
          onRemove={() => removeEndpoint(endpoint.id)}
        />
      ))}

      <div className="ui-inline">
        <button type="button" className="btn small" disabled={webhooks.endpoints.length >= MAX_WEBHOOK_ENDPOINTS} onClick={addEndpoint}>
          {t('int.webhookAdd')}
        </button>
        <span className="field-hint">{t('int.webhookCount', { n: webhooks.endpoints.length, max: MAX_WEBHOOK_ENDPOINTS })}</span>
      </div>

      <Callout tone="info">{t('int.webhookSecurity')}</Callout>
    </Section>
  );
}
