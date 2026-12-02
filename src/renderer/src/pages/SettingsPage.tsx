import { useEffect, useId, useState } from 'react';
import type { AppInfo, AppSettings, AudioFeatureStatus } from '../../../shared/types';
import type { OsdConfig, UpdateState } from '../../../shared/app-features';
import { api } from '../api';
import { useFeatures } from '../features/useFeatures';
import { getLangPref, setLangPref, t, useLang, type LangPref } from '../i18n';
import { useDialogs } from '../components/Dialogs';
import { Icon, type IconName } from '../components/icons';
import { Row } from '../components/SettingControl';
import { Badge, Callout, PageHeader, Section, Select, Slider, Switch } from '../components/ui';
import { BatteryHealthSection } from '../features/battery/BatteryHealthSection';
import { AmbientSettingsSection } from '../features/ambient/AmbientSettingsSection';
import { AudioReactiveSettingsSection } from '../features/ambient/AudioReactiveSettingsSection';
import { HotkeysSection } from '../features/hotkeys/HotkeysSection';
import { IntegrationSections } from '../features/integrations/IntegrationSections';

function ToggleRow({ label, desc, checked, onChange, badge, icon }: { label: string; desc?: string; checked: boolean; onChange: (v: boolean) => void; badge?: React.ReactNode; icon?: IconName }) {
  const id = useId();
  return (
    <Row label={label} htmlFor={id} tags={badge} desc={desc} icon={icon}>
      <Switch id={id} label={label} checked={checked} onChange={onChange} />
    </Row>
  );
}

const OSD_ICON: Record<'profile' | 'dpi' | 'battery' | 'charged' | 'mic', IconName> = {
  profile: 'layers', dpi: 'crosshair', battery: 'battery', charged: 'charging', mic: 'mic'
};

export type SettingsPageTarget = 'lighting' | 'batteries' | 'integrations' | 'diagnostics' | 'protocol';

export function SettingsPage({ settings, onNavigate, focusSection }: {
  settings: AppSettings;
  onNavigate?: (page: SettingsPageTarget) => void;
  focusSection?: string | null;
}) {
  const dialogs = useDialogs();
  useLang();
  const { config: fx, set: setFx, error: fxError, reload: reloadFx } = useFeatures();
  useEffect(() => {
    if (!focusSection) return;
    const section = document.getElementById(`set-sec-${focusSection}`);
    if (!section) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    section.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    const heading = section.querySelector<HTMLElement>('h2');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }, [focusSection]);
  const [upd, setUpd] = useState<UpdateState | null>(null);
  useEffect(() => { void api.invoke('update:state').then(setUpd); return api.on('update:changed', setUpd); }, []);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [audio, setAudio] = useState<AudioFeatureStatus[]>([]);
  useEffect(() => {
    void api.invoke('app:info').then(setInfo);
    void api.invoke('audio:features').then(setAudio);
  }, []);
  const set = (p: Partial<AppSettings>) => void api.invoke('settings:set', p);
  const batteryDesc = useId();

  const setExperimental = async (on: boolean) => {
    if (on && !(await dialogs.confirm({
      title: t('set.expConfirmTitle'), danger: true, confirmLabel: t('set.expConfirm'), body: t('set.expConfirmBody')
    }))) return;
    set({ experimental: on });
  };

  const setRazerWrites = async (on: boolean) => {
    if (on && !(await dialogs.confirm({
      title: t('set.razerConfirmTitle'), danger: true, confirmLabel: t('set.razerConfirm'), body: t('set.razerConfirmBody')
    }))) return;
    set({ allowRazerWrites: on });
  };
  const setUserScripts = async (on: boolean) => {
    if (on && !(await dialogs.confirm({
      title: t('set.scriptsConfirmTitle'), danger: true, confirmLabel: t('set.scriptsConfirm'), body: t('set.scriptsConfirmBody')
    }))) return;
    set({ allowUserScripts: on });
  };

  return (
    <div className="page-scroll pg" data-shot="scroll">
      <div className="page-inner">
        <PageHeader icon="gear" title={t('set.title')} lead={t('set.lead')} />

        {fxError && (
          <Callout tone="danger">
            {fxError}{' '}
            <button type="button" className="btn small" onClick={reloadFx}>{t('state.retry')}</button>
          </Callout>
        )}

        <div className="pg-groups">
          <Section icon="power" title={t('set.grp.startup')}>
            <ToggleRow icon="power" label={t('set.startAtLogin')} desc={t('set.startAtLoginDesc')} checked={settings.startAtLogin} onChange={(v) => set({ startAtLogin: v })} />
            <ToggleRow icon="monitor" label={t('set.startMin')} desc={t('set.startMinDesc')} checked={settings.startMinimized} onChange={(v) => set({ startMinimized: v })} />
            <ToggleRow icon="layers" label={t('set.tray')} desc={t('set.trayDesc')} checked={settings.closeToTray} onChange={(v) => set({ closeToTray: v })} />
          </Section>

          <Section icon="headset" title={t('set.grp.devices')}>
            <ToggleRow icon="link" label={t('set.appSwitch')} desc={t('set.appSwitchDesc')}
              checked={settings.appSwitching} onChange={(v) => set({ appSwitching: v })} />
            <div className="row row-fader">
              <Slider label={t('set.lowBattery')} icon={<Icon name="charging" size={16} />} unit="%" value={settings.lowBatteryWarning} min={0} max={50} step={5} describedBy={batteryDesc}
                lowLabel={t('common.off')} highLabel="50%" onCommit={(v) => set({ lowBatteryWarning: v })} />
              <p className="row-desc" id={batteryDesc}>{t('set.lowBatteryDesc')}</p>
            </div>
            <Row icon="refresh" label={t('set.refresh')} desc={t('set.refreshDesc')}>
              <Select label={t('set.refresh')} hideLabel value={settings.statusPollMs}
                options={[5000, 10000, 30000, 60000].map((v) => ({ value: v, label: t('set.every', { n: v / 1000 }) }))}
                onChange={(v) => set({ statusPollMs: v })} />
            </Row>
            <ToggleRow icon="sparkles" label={t('set.mock')} desc={t('set.mockDesc')}
              checked={settings.mockDevices} onChange={(v) => set({ mockDevices: v })} />
          </Section>

          <Section icon="info" title={t('set.language')}>
            <Row icon="info" label={t('set.language')} desc={t('set.languageDesc')}>
              <Select label={t('set.language')} hideLabel value={getLangPref()} onChange={(v) => setLangPref(v as LangPref)}
                options={[{ value: 'auto', label: t('set.langAuto') }, { value: 'fr', label: 'Français' }, { value: 'en', label: 'English' }]} />
            </Row>
          </Section>

          {fx && <HotkeysSection config={fx} set={setFx} />}
          {fx && <BatteryHealthSection config={fx} set={setFx} />}
          {fx && <AmbientSettingsSection config={fx} set={setFx} onOpenLighting={onNavigate ? () => onNavigate('lighting') : undefined} />}
          {fx && <AudioReactiveSettingsSection config={fx} set={setFx} />}
          {fx && <IntegrationSections config={fx} set={setFx} />}

          {fx && (
            <Section icon="signal" title={t('set.osd')} lead={t('set.osdLead')}>
              <ToggleRow icon="monitor" label={t('set.osdEnable')} desc={t('set.osdEnableDesc')} checked={fx.osd.enabled} onChange={(enabled) => void setFx({ osd: { ...fx.osd, enabled } })} />
              {fx.osd.enabled && (
                <>
                  {(['profile', 'dpi', 'battery', 'charged', 'mic'] as const).map((k) => (
                    <ToggleRow key={k} icon={OSD_ICON[k]} label={t(`osd.kind.${k}` as 'osd.kind.profile')} checked={fx.osd.events[k]}
                      onChange={(v) => void setFx({ osd: { ...fx.osd, events: { ...fx.osd.events, [k]: v } } })} />
                  ))}
                  <Row icon="move" label={t('set.osdPosition')}>
                    <Select label={t('set.osdPosition')} hideLabel value={fx.osd.position} onChange={(position) => void setFx({ osd: { ...fx.osd, position } })}
                      options={(['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'] as OsdConfig['position'][]).map((v) => ({ value: v, label: t(`set.pos.${v}` as 'set.pos.top-left') }))} />
                  </Row>
                  <div className="row row-fader">
                    <Slider label={t('set.osdDuration')} icon={<Icon name="timer" size={16} />} unit=" s" value={fx.osd.durationMs / 1000} min={1} max={8} step={0.5} onCommit={(v) => void setFx({ osd: { ...fx.osd, durationMs: v * 1000 } })} />
                  </div>
                  <div className="row row-fader">
                    <Slider label={t('set.osdOpacity')} icon={<Icon name="sun" size={16} />} unit="%" value={Math.round(fx.osd.opacity * 100)} min={30} max={100} step={5} onCommit={(v) => void setFx({ osd: { ...fx.osd, opacity: v / 100 } })} />
                  </div>
                  <Row icon="play" label={t('set.osdTest')}><button type="button" className="btn" onClick={() => void api.invoke('osd:test')}>{t('set.osdTest')}</button></Row>
                </>
              )}
            </Section>
          )}

          {fx && (
            <Section icon="download" title={t('set.updates')} lead={t('set.updatesLead', { v: upd?.current ?? '' })}>
              <ToggleRow icon="refresh" label={t('set.autoUpdate')} desc={t('set.autoUpdateDesc')}
                checked={fx.autoUpdate} onChange={(v) => void setFx({ autoUpdate: v })} />
              <Row icon="download" label={t('set.checkNow')} desc={upd ? updateText(upd) : undefined}>
                {upd?.phase === 'ready'
                  ? <button type="button" className="btn primary" onClick={() => void api.invoke('update:install')}>{t('upd.restart')}</button>
                  : upd?.phase === 'available' && upd.url
                    ? <button type="button" className="btn primary" onClick={() => void api.invoke('app:openExternal', upd.url!)}>{t('upd.download')}</button>
                    : <button type="button" className="btn" disabled={upd?.phase === 'checking' || upd?.phase === 'downloading'} onClick={() => void api.invoke('update:check').then(setUpd)}>{t('set.checkNow')}</button>}
              </Row>
            </Section>
          )}

          <Section icon="lock" title={t('set.privacy')}>
            <Callout tone="info" icon="lock">{t('set.noTelemetry')}</Callout>
            {onNavigate && (
              <Row icon="rec" label={t('set.diagnostics')} desc={t('set.diagnosticsDesc')}>
                <button type="button" className="btn" onClick={() => onNavigate('diagnostics')}>{t('set.openDiagnostics')}</button>
              </Row>
            )}
            {onNavigate && (
              <Row icon="sliders" label={t('set.protocolEditor')} desc={t('set.protocolEditorDesc')}>
                <button type="button" className="btn" onClick={() => onNavigate('protocol')}>{t('set.openProtocolEditor')}</button>
              </Row>
            )}
          </Section>

          <Section id="set-sec-experimental" icon="flask" title={t('set.exp')} className={settings.experimental ? 'exp-on' : ''}
            lead={t('set.expLead')}>
            <ToggleRow icon="flask" label={t('set.expSend')} badge={<Badge kind="exp">{t('set.expBadge')}</Badge>}
              desc={t('set.expSendDesc')}
              checked={settings.experimental} onChange={(v) => void setExperimental(v)} />
            {settings.experimental && <Callout tone="warn">{t('set.expOn')}</Callout>}
            <ToggleRow icon="plug" label={t('set.razer')} badge={<Badge kind="exp">{t('set.expBadge')}</Badge>}
              desc={t('set.razerDesc')}
              checked={!!settings.allowRazerWrites} onChange={(v) => void setRazerWrites(v)} />
            <ToggleRow icon="plug" label={t('set.scripts')} desc={t('set.scriptsDesc')}
              checked={!!settings.allowUserScripts} onChange={(v) => void setUserScripts(v)} />
          </Section>

          <Section icon="speaker" title={t('set.audio')} lead={t('set.audioLead')}>
            {audio.map((a) => (
              <Row key={a.id} icon="speaker" label={a.label} desc={a.reason}>
                <Badge kind="stub">{t('set.notAvailable')}</Badge>
              </Row>
            ))}
          </Section>

          {info && (
            <Section icon="tools" title={t('set.about')}>
              <dl className="facts">
                <div><dt>{t('set.version')}</dt><dd>{info.name} <span className="num">{info.version}</span></dd></div>
                <div><dt>{t('set.platform')}</dt><dd className="num">{info.platform}</dd></div>
                <div><dt>{t('set.hid')}</dt><dd>{info.hidAvailable ? t('set.hidOk') : t('set.hidKo', { err: info.hidError ?? t('set.unknownError') })}</dd></div>
                <div><dt>{t('set.appDetect')}</dt><dd>{info.foregroundMethod}</dd></div>
                <div><dt>{t('set.dataFolder')}</dt><dd><button type="button" className="btn link mono path" onClick={() => void api.invoke('app:openUserData')}>{info.userData}</button></dd></div>
              </dl>
              <h3 className="sub-head">{t('set.protocols')}</h3>
              <ul className="plain">
                {info.protocols.map((p) => <li key={p.id}><code>{p.id}</code> <span>{p.name}</span> <span className="muted">· {t('set.protoExp', { n: p.experimentalCount })}</span></li>)}
              </ul>
              {info.specs.length > 0 && (
                <>
                  <h3 className="sub-head">{t('set.specs')}</h3>
                  <ul className="plain">
                    {info.specs.map((s) => (
                      <li key={s.name}>
                        <span className={`spec-state ${s.integrated ? 'ok' : ''}`}><span className={`led ${s.integrated ? 'on' : 'idle'}`} aria-hidden="true" />{s.integrated ? t('set.specIntegrated') : t('set.specPending')}</span>
                        <code>{s.name}</code> <span className="muted">{s.detail}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}

function updateText(u: UpdateState): string {
  switch (u.phase) {
    case 'checking': return t('upd.checking');
    case 'none': return t('upd.none');
    case 'downloading': return t('upd.downloading', { v: u.latest ?? '', p: u.percent ?? 0 });
    case 'ready': return t('upd.ready', { v: u.latest ?? '' });
    case 'available': return t('upd.available', { v: u.latest ?? '' });
    case 'error': return t('upd.error', { m: u.message ?? '' });
    default: return u.selfUpdate ? '' : t('upd.manual');
  }
}
