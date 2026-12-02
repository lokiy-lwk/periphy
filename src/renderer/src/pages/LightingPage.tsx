import { useEffect, useRef, useState } from 'react';
import type { LightingPlanItem, LightingScene, LightingSyncResult, OpenRgbController, SceneEffect } from '../../../shared/app-features';
import { api } from '../api';
import { useDialogs } from '../components/Dialogs';
import { Icon } from '../components/icons';
import { Badge, Callout, PageHeader, Section, Select, Slider, StatePanel, Switch } from '../components/ui';
import { useFeatures } from '../features/useFeatures';
import { t } from '../i18n';

const EFFECTS: SceneEffect[] = ['static', 'breathing', 'spectrum', 'wave', 'off'];

export function LightingPage() {
  const dialogs = useDialogs();
  const { config, set, error: configError, reload } = useFeatures();
  const [scene, setScene] = useState<LightingScene | null>(null);
  const [plan, setPlan] = useState<LightingPlanItem[]>([]);
  const [results, setResults] = useState<LightingSyncResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [rgb, setRgb] = useState<{ ok: boolean; controllers: OpenRgbController[]; error?: string } | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => { if (config && !scene) setScene(config.scene); }, [config, scene]);
  useEffect(() => { if (scene) void api.invoke('lighting:plan', scene).then(setPlan); }, [scene]);

  if (!config || !scene) {
    return (
      <div className="page-scroll pg">
        <div className="page-inner">
          <PageHeader icon="bulb" title={t('light.title')} lead={t('light.lead')} />
          <StatePanel tone={configError ? 'danger' : 'loading'} icon={configError ? 'warn' : 'refresh'}
            title={configError ? t('state.error') : t('common.loading')} body={configError ?? undefined}
            actions={configError ? <button type="button" className="btn" onClick={reload}>{t('state.retry')}</button> : undefined} />
        </div>
      </div>
    );
  }
  const change = (patch: Partial<LightingScene>) => {
    const next = { ...scene, ...patch };
    setScene(next);
    setResults(null);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void set({ scene: next }), 300);
  };
  const sync = async () => {
    setBusy(true);
    try { setResults(await api.invoke('lighting:sync', scene)); } catch (e) { dialogs.toast('err', (e as Error).message); } finally { setBusy(false); }
  };
  const listRgb = async (apply: boolean) => {
    setBusy(true);
    try { setRgb(await api.invoke('lighting:openrgb', apply)); } finally { setBusy(false); }
  };
  const res = (id: string) => results?.find((r) => r.deviceId === id);

  return (
    <div className="page-scroll pg">
      <div className="page-inner">
        <PageHeader icon="bulb" title={t('light.title')} lead={t('light.lead')} />

        <Section title={t('light.scene')}>
          <div className="af-scene">
            <div className="af-swatch" style={{ ['--c1' as string]: scene.color1, ['--c2' as string]: scene.color2, opacity: 0.35 + scene.brightness / 160 }} data-effect={scene.effect} aria-hidden="true" />
            <div className="af-scene-controls">
              <Select label={t('light.effect')} value={scene.effect} options={EFFECTS.map((e) => ({ value: e, label: t(`light.fx.${e}` as 'light.fx.static') }))} onChange={(effect) => change({ effect })} />
              <div className="af-colors">
                <label className="af-field"><span className="ctl-label">{t('light.color1')}</span>
                  <input type="color" className="af-color" value={scene.color1} onChange={(e) => change({ color1: e.target.value })} /></label>
                <label className="af-field"><span className="ctl-label">{t('light.color2')}</span>
                  <input type="color" className="af-color" value={scene.color2} onChange={(e) => change({ color2: e.target.value })} /></label>
              </div>
              <Slider label={t('light.brightness')} unit="%" value={scene.brightness} min={0} max={100} step={5} onCommit={(brightness) => change({ brightness })} />
              <Slider label={t('light.speed')} value={scene.speed} min={1} max={10} step={1} onCommit={(speed) => change({ speed })} />
            </div>
          </div>
          <div className="af-actions">
            <button type="button" className="btn primary" disabled={busy || plan.every((p) => p.unsupported)} onClick={() => void sync()}><Icon name="sparkles" size={14} />{t('light.syncAll')}</button>
            <span className="muted">{t('light.syncHint')}</span>
          </div>
        </Section>

        <Section title={t('light.devices')} lead={t('light.devicesLead')}>
          {plan.length === 0 && <p className="muted">{t('light.noDevices')}</p>}
          <ul className="af-plan">
            {plan.map((p) => {
              const r = res(p.deviceId);
              return (
                <li key={p.deviceId} className="af-plan-row">
                  <div className="af-plan-head">
                    <strong>{p.name}</strong>
                    {p.unsupported ? <Badge kind="stub">{t('light.noLighting')}</Badge>
                      : r ? (r.ok ? <Badge kind="ok">{r.deferred.length && !r.sent.length ? t('light.deferred') : t('light.applied')}</Badge> : <Badge kind="danger">{t('light.failed')}</Badge>)
                        : <Badge kind="neutral">{t('light.ready')}</Badge>}
                  </div>
                  {!p.unsupported && <p className="row-desc mono">{Object.keys(p.settings).join(', ') || '-'}{p.skipped.length ? ` · ${t('light.skipped')}: ${p.skipped.join('; ')}` : ''}</p>}
                  {r?.errors.map((er) => <p key={er} className="row-desc af-err">{er}</p>)}
                  {r && r.deferred.length > 0 && <p className="row-desc">{t('light.deferredNote')}</p>}
                </li>
              );
            })}
          </ul>
        </Section>

        <Section title={t('light.openrgb')} lead={t('light.openrgbLead')} aside={<Badge kind="exp">{t('common.optional')}</Badge>}>
          <div className="row">
            <div className="row-text"><div className="row-label"><span className="ctl-label">{t('light.openrgbEnable')}</span></div><p className="row-desc">{t('light.openrgbDesc')}</p></div>
            <Switch label={t('light.openrgbEnable')} checked={config.openrgb.enabled} onChange={(enabled) => void set({ openrgb: { ...config.openrgb, enabled } })} />
          </div>
          {config.openrgb.enabled && (
            <>
              <div className="af-fields">
                <label className="af-field"><span className="ctl-label">{t('light.host')}</span>
                  <input className="af-input mono" defaultValue={config.openrgb.host} onBlur={(e) => void set({ openrgb: { ...config.openrgb, host: e.target.value.trim() || '127.0.0.1' } })} /></label>
                <label className="af-field"><span className="ctl-label">{t('light.port')}</span>
                  <input className="af-input num" type="number" min={1} max={65535} defaultValue={config.openrgb.port} onBlur={(e) => void set({ openrgb: { ...config.openrgb, port: Number(e.target.value) || 6742 } })} /></label>
              </div>
              <div className="af-actions">
                <button type="button" className="btn" disabled={busy} onClick={() => void listRgb(false)}>{t('light.listControllers')}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => void listRgb(true)}>{t('light.applyColor')}</button>
              </div>
              {rgb && !rgb.ok && <Callout tone="warn">{rgb.error}</Callout>}
              {rgb?.ok && (
                <ul className="plain">
                  {rgb.controllers.length === 0 && <li className="muted">{t('light.noControllers')}</li>}
                  {rgb.controllers.map((c) => <li key={c.index}><strong>{c.name}</strong> <span className="muted">{c.vendor} · {t('light.leds', { n: c.ledCount })}</span></li>)}
                </ul>
              )}
            </>
          )}
        </Section>
      </div>
    </div>
  );
}
