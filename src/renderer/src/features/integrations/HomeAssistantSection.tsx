// Home Assistant publishing: base URL, masked long-lived token, entity prefix and a live test.
import { useState } from 'react';
import type {
  IntegrationsHomeAssistantConfig, IntegrationsHomeAssistantStatus
} from '../../../../shared/app-features';
import { api } from '../../api';
import { Badge, Callout, Section, Select, Switch } from '../../components/ui';
import { Row } from '../../components/SettingControl';
import { entityIds, validateEntityPrefix, validateHomeAssistantUrl, type EntityPrefixError, type HomeAssistantUrlError } from '../../lib/integration-form';
import { fmtTime, t, type MsgKey } from '../../i18n';
import { CommitText, PasswordField } from './fields';

function stateKind(state: IntegrationsHomeAssistantStatus['state']): 'ok' | 'warn' | 'neutral' | 'danger' {
  if (state === 'ready') return 'ok';
  if (state === 'error') return 'danger';
  if (state === 'unconfigured') return 'warn';
  return 'neutral';
}

function baseUrlError(raw: string): MsgKey | null {
  const error: HomeAssistantUrlError | null = validateHomeAssistantUrl(raw);
  if (error === 'empty') return 'int.err.urlEmpty';
  if (error === 'invalid') return 'int.urlInvalid';
  if (error === 'protocol') return 'int.haHttps';
  if (error === 'credentials') return 'int.urlCredentials';
  if (error === 'toolong') return 'int.err.urlLong';
  return null;
}

function prefixError(raw: string): MsgKey | null {
  const error: EntityPrefixError | null = validateEntityPrefix(raw);
  if (error === 'format') return 'int.err.prefixFormat';
  if (error === 'toolong') return 'int.err.prefixLong';
  return null;
}

export function HomeAssistantSection({ homeAssistant, status, onChange }: {
  homeAssistant: IntegrationsHomeAssistantConfig;
  status: IntegrationsHomeAssistantStatus;
  onChange: (patch: Partial<IntegrationsHomeAssistantConfig>) => void;
}) {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const r = await api.invoke('integrations:testHomeAssistant');
      setResult({ ok: r.ok, text: r.message });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Section
      icon="signal"
      title={t('int.homeAssistant')}
      lead={t('int.homeAssistantLead')}
      aside={<Badge kind={stateKind(status.state)}>{t(`int.state.${status.state}` as 'int.state.off')}</Badge>}
    >
      <Row icon="signal" label={t('int.haEnable')} desc={t('int.haEnableDesc')}>
        <Switch label={t('int.haEnable')} checked={homeAssistant.enabled} onChange={(enabled) => onChange({ enabled })} />
      </Row>

      <div className="ui-grid ui-grid-pad">
        <CommitText
          label={t('int.haUrl')}
          value={homeAssistant.baseUrl}
          onCommit={(baseUrl) => onChange({ baseUrl })}
          validate={baseUrlError}
          placeholder="https://homeassistant.local:8123"
          hint={t('int.haUrlDesc')}
          mono
          maxLength={512}
          type="url"
        />
        <CommitText
          label={t('int.haPrefix')}
          value={homeAssistant.entityPrefix}
          onCommit={(entityPrefix) => onChange({ entityPrefix })}
          validate={prefixError}
          placeholder="periphy"
          hint={t('int.haPrefixDesc')}
          mono
          maxLength={24}
        />
      </div>

      <PasswordField
        label={t('int.haToken')}
        value={homeAssistant.token}
        onCommit={(token) => onChange({ token })}
        placeholder={t('int.haTokenPlaceholder')}
        hint={t('int.haTokenDesc')}
        maxLength={512}
      />

      <div className="ui-grid ui-grid-pad">
        <Row label={t('int.haInterval')} desc={t('int.haIntervalDesc')}>
          <Select
            label={t('int.haInterval')} hideLabel value={homeAssistant.publishIntervalMs}
            options={[15_000, 30_000, 60_000, 300_000].map((ms) => ({ value: ms, label: ms < 60_000 ? `${ms / 1000} s` : `${ms / 60_000} min` }))}
            onChange={(publishIntervalMs) => onChange({ publishIntervalMs })}
          />
        </Row>
        <Row label={t('int.haEntityPreview')} desc={t('int.haEntityPreviewDesc')}>
          <button type="button" className="btn small" disabled={testing || !homeAssistant.baseUrl || !homeAssistant.token} onClick={() => void test()}>
            {testing ? t('int.testing') : t('int.test')}
          </button>
        </Row>
      </div>

      <p className="row-desc">{t('int.haEntities')}</p>
      <ul className="plain mono int-entity-list">
        {entityIds(homeAssistant.entityPrefix).map((id) => <li key={id}>{id}</li>)}
      </ul>

      {status.lastPublishAt !== null && <p className="row-desc">{t('int.haLast', { time: fmtTime(status.lastPublishAt) })}</p>}
      {status.lastError && <Callout tone="danger">{status.lastError}</Callout>}
      {result && (
        <p className={result.ok ? 'field-hint ok' : 'field-hint err'} role={result.ok ? undefined : 'alert'}>
          {result.ok ? t('int.testOk') : t('int.testFailed')} — {result.text}
        </p>
      )}

      <Callout tone="info">{t('int.haSecurity')}</Callout>
    </Section>
  );
}
