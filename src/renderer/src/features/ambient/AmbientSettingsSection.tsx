import { useEffect, useState } from 'react';
import type { AmbientConfig, AmbientEdge, AmbientLayoutKind, AmbientStatus, AppFeaturesConfig } from '../../../../shared/app-features';
import { api } from '../../api';
import { Badge, Callout, Section, Select, Slider, Switch } from '../../components/ui';
import { Row } from '../../components/SettingControl';
import { useDialogs } from '../../components/Dialogs';
import { fmtTime, t } from '../../i18n';

const LAYOUTS: AmbientLayoutKind[] = ['edge', 'border', 'grid'];
const EDGES: AmbientEdge[] = ['top', 'bottom', 'left', 'right'];

export function AmbientSettingsSection({ config, set, onOpenLighting }: {
  config: AppFeaturesConfig;
  set: (patch: Partial<AppFeaturesConfig>) => Promise<AppFeaturesConfig>;
  onOpenLighting?: () => void;
}) {
  const dialogs = useDialogs();
  const ambient = config.ambient;
  const [status, setStatus] = useState<AmbientStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => api.invoke('ambient:state')
      .then((s) => { if (alive) { setStatus(s); setError(null); } })
      .catch((e: Error) => { if (alive) setError(e.message); });
    void load();
    const timer = setInterval(load, 2000);
    return () => { alive = false; clearInterval(timer); };
  }, []);

  const save = (patch: Partial<AmbientConfig>) => {
    void set({ ambient: { ...ambient, ...patch } }).catch((e: Error) => {
      setError(e.message);
      dialogs.toast('err', e.message);
    });
  };
  const saveLayout = (patch: Partial<AmbientConfig['layout']>) => save({ layout: { ...ambient.layout, ...patch } });

  const run = async (action: 'start' | 'stop') => {
    setBusy(true);
    try {
      setStatus(action === 'start' ? await api.invoke('ambient:start') : await api.invoke('ambient:stop'));
      setError(null);
    } catch (e) {
      const message = (e as Error).message;
      setError(message);
      dialogs.toast('err', message);
    } finally {
      setBusy(false);
    }
  };

  const enabled = ambient.enabled;
  const audioMode = status?.mode === 'audio';
  const running = !!status?.running && !audioMode;

  return (
    <Section
      icon="waves"
      title={t('amb.title')}
      lead={t('amb.lead')}
      aside={audioMode ? <Badge kind="neutral">{t('aud.mode')}</Badge> : running ? <Badge kind="ok">{t('amb.running')}</Badge> : enabled ? <Badge kind="warn">{t('amb.stopped')}</Badge> : <Badge kind="neutral">{t('common.off')}</Badge>}
    >
      {audioMode && <Callout tone="info">{t('amb.audioActive')}</Callout>}
      <Row icon="bulb" label={t('amb.enable')} desc={t('amb.enableDesc')}>
        <Switch label={t('amb.enable')} checked={enabled} disabled={busy} onChange={(on) => void run(on ? 'start' : 'stop')} />
      </Row>

      <div className="ui-grid ui-grid-pad">
        <div className="ui-field">
          <span className="field-label">{t('amb.layout')}</span>
          <Select
            label={t('amb.layout')}
            hideLabel
            value={ambient.layout.kind}
            options={LAYOUTS.map((kind) => ({ value: kind, label: t(`amb.layout.${kind}` as 'amb.layout.edge') }))}
            onChange={(kind) => saveLayout({ kind })}
          />
          <span className="field-hint">{t('amb.layoutDesc')}</span>
        </div>
        {ambient.layout.kind === 'edge' && (
          <div className="ui-field">
            <span className="field-label">{t('amb.edge')}</span>
            <Select
              label={t('amb.edge')}
              hideLabel
              value={ambient.layout.edge}
              options={EDGES.map((edge) => ({ value: edge, label: t(`amb.edge.${edge}` as 'amb.edge.top') }))}
              onChange={(edge) => saveLayout({ edge })}
            />
            <span className="field-hint">{t('amb.edgeDesc')}</span>
          </div>
        )}
        {ambient.layout.kind === 'grid' && (
          <>
            <div className="ui-field">
              <span className="field-label">{t('amb.cols')}</span>
              <Select
                label={t('amb.cols')}
                hideLabel
                value={ambient.layout.cols}
                options={Array.from({ length: 8 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))}
                onChange={(cols) => saveLayout({ cols })}
              />
            </div>
            <div className="ui-field">
              <span className="field-label">{t('amb.rows')}</span>
              <Select
                label={t('amb.rows')}
                hideLabel
                value={ambient.layout.rows}
                options={Array.from({ length: 8 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))}
                onChange={(rows) => saveLayout({ rows })}
              />
            </div>
          </>
        )}
      </div>

      <div className="row row-fader">
        <Slider label={t('amb.fps')} unit=" fps" value={ambient.fps} min={1} max={30} step={1}
          onCommit={(fps) => save({ fps })} />
        <p className="row-desc">{t('amb.fpsDesc')}</p>
      </div>
      <div className="row row-fader">
        <Slider label={t('amb.brightness')} unit="%" value={ambient.brightness} min={0} max={100} step={5}
          onCommit={(brightness) => save({ brightness })} />
        <p className="row-desc">{t('amb.brightnessDesc')}</p>
      </div>
      <div className="row row-fader">
        <Slider label={t('amb.saturation')} unit="%" value={ambient.saturation} min={0} max={200} step={5}
          onCommit={(saturation) => save({ saturation })} />
        <p className="row-desc">{t('amb.saturationDesc')}</p>
      </div>
      <div className="row row-fader">
        <Slider label={t('amb.smoothing')} unit="%" value={ambient.smoothing} min={0} max={95} step={5}
          onCommit={(smoothing) => save({ smoothing })} />
        <p className="row-desc">{t('amb.smoothingDesc')}</p>
      </div>
      <div className="row row-fader">
        <Slider label={t('amb.thickness')} unit="%" value={Math.round(ambient.layout.thickness * 100)} min={2} max={50} step={1}
          onCommit={(thickness) => saveLayout({ thickness: thickness / 100 })} />
        <p className="row-desc">{t('amb.thicknessDesc')}</p>
      </div>

      <div className="ui-actions">
        <button type="button" className="btn" disabled={busy || !enabled || audioMode} onClick={() => void run('start')}>{t('common.start')}</button>
        <button type="button" className="btn" disabled={busy || !running} onClick={() => void run('stop')}>{t('common.stop')}</button>
        {onOpenLighting && (
          <button type="button" className="btn ghost" onClick={onOpenLighting}>{t('amb.openLighting')}</button>
        )}
      </div>

      <dl className="facts ui-facts">
        <div><dt>{t('amb.status')}</dt><dd>{audioMode ? t('aud.mode') : running ? t('amb.running') : enabled ? t('amb.stopped') : t('common.off')}</dd></div>
        <div><dt>{t('amb.devices')}</dt><dd className="num">{status?.devices ?? 0}</dd></div>
        <div><dt>{t('amb.fpsActual')}</dt><dd className="num">{status?.fps ?? ambient.fps}</dd></div>
        <div><dt>{t('amb.lastFrame')}</dt><dd className="num">{status?.lastAt ? fmtTime(status.lastAt) : t('amb.never')}</dd></div>
      </dl>

      {error && <Callout tone="danger">{error}</Callout>}
      {!error && status?.error && <Callout tone="danger">{status.error}</Callout>}
      {!error && !status?.error && enabled && !running && !audioMode && <Callout tone="warn">{t('amb.notRunning')}</Callout>}
    </Section>
  );
}
