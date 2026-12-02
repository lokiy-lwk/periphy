import { useCallback, useEffect, useState } from 'react';
import type { IntegrationsStatus } from '../../../shared/app-features';
import { api } from '../api';
import { useDialogs } from '../components/Dialogs';
import { Badge, Callout, PageHeader, Section, StatePanel, Switch } from '../components/ui';
import { copyText } from '../lib/clipboard';
import { useFeatures } from '../features/useFeatures';
import { IntegrationSections } from '../features/integrations/IntegrationSections';
import { fmtTime, t } from '../i18n';

export function IntegrationsPage() {
  const dialogs = useDialogs();
  const { config, set, error: configError, reload } = useFeatures();
  const [st, setSt] = useState<IntegrationsStatus | null>(null);
  const [reveal, setReveal] = useState(false);
  const refresh = useCallback(() => api.invoke('integrations:status').then(setSt), []);
  useEffect(() => { void refresh(); const h = setInterval(() => void refresh(), 3000); return () => clearInterval(h); }, [refresh]);

  if (!config) {
    return (
      <div className="page-scroll pg">
        <div className="page-inner">
          <PageHeader icon="plug" title={t('int.title')} lead={t('int.lead')} />
          <StatePanel tone={configError ? 'danger' : 'loading'} icon={configError ? 'warn' : 'refresh'}
            title={configError ? t('state.error') : t('common.loading')} body={configError ?? undefined}
            actions={configError ? <button type="button" className="btn" onClick={reload}>{t('state.retry')}</button> : undefined} />
        </div>
      </div>
    );
  }
  const toggle = async (httpEnabled: boolean) => {
    if (httpEnabled && !(await dialogs.confirm({ title: t('int.enableTitle'), body: t('int.enableBody'), confirmLabel: t('int.enable') }))) return;
    await set({ integrations: { ...config.integrations, httpEnabled } });
    await refresh();
  };
  const copy = async (text: string) => {
    const copied = await copyText(text);
    dialogs.toast(copied ? 'ok' : 'err', t(copied ? 'common.copied' : 'common.copyFailed'));
  };
  const regen = async () => {
    if (!(await dialogs.confirm({ title: t('int.regenTitle'), body: t('int.regenBody'), confirmLabel: t('int.regen'), danger: true }))) return;
    setSt(await api.invoke('integrations:regenerateToken'));
  };
  const example = st?.port ? `curl -H "Authorization: Bearer <token>" -d '{"type":"osd","title":"Boss fight"}' http://127.0.0.1:${st.port}/v1/events` : '';

  return (
    <div className="page-scroll pg">
      <div className="page-inner">
        <PageHeader icon="plug" title={t('int.title')} lead={t('int.lead')} />

        <Section title={t('int.http')} lead={t('int.httpLead')} aside={st?.enabled ? <Badge kind="ok">{t('int.running')}</Badge> : <Badge kind="neutral">{t('common.off')}</Badge>}>
          <div className="row">
            <div className="row-text"><div className="row-label"><span className="ctl-label">{t('int.httpEnable')}</span></div><p className="row-desc">{t('int.httpDesc')}</p></div>
            <Switch label={t('int.httpEnable')} checked={config.integrations.httpEnabled} onChange={(v) => void toggle(v)} />
          </div>
          {st?.enabled && (
            <dl className="facts">
              <div><dt>{t('int.address')}</dt><dd className="mono">127.0.0.1:{st.port}</dd></div>
              <div><dt>{t('int.portFile')}</dt><dd className="mono path">{st.portFile}</dd></div>
              <div>
                <dt>{t('int.token')}</dt>
                <dd className="af-token">
                  <code className="mono">{reveal ? st.token : '•'.repeat(16)}</code>
                  <button type="button" className="btn small" onClick={() => setReveal(!reveal)}>{reveal ? t('int.hide') : t('int.show')}</button>
                  <button type="button" className="btn small" onClick={() => void copy(st.token)}>{t('common.copy')}</button>
                  <button type="button" className="btn small ghost" onClick={() => void regen()}>{t('int.regen')}</button>
                </dd>
              </div>
            </dl>
          )}
          {st?.enabled && <pre className="af-code" tabIndex={0}>{example}</pre>}
          <Callout tone="info">{t('int.security')}</Callout>
        </Section>

        {st?.enabled && (
          <Section title={t('int.recent')}>
            {st.lastEvents.length === 0 ? <p className="muted">{t('int.noEvents')}</p> : (
              <ul className="plain">
                {st.lastEvents.map((e, i) => <li key={i}><span className="num">{fmtTime(e.at)}</span> <code>{e.event}</code> {e.ok ? <Badge kind="ok">OK</Badge> : <Badge kind="danger">{t('light.failed')}</Badge>}</li>)}
              </ul>
            )}
          </Section>
        )}

        <IntegrationSections config={config} set={set} status={st} />
      </div>
    </div>
  );
}
