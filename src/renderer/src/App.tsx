import { useEffect, useRef, useState } from 'react';
import type { AppSettings, DeviceCategory, DeviceSummary, ProfileStoreData } from '../../shared/types';
import { CATEGORY_ORDER, isDeviceCategory } from '../../shared/categories';
import { api, useEvent } from './api';
import { useDialogs } from './components/Dialogs';
import { Icon, type IconName } from './components/icons';
import { DeviceArt } from './components/art/DeviceArt';
import { hasUnsavedChanges } from './lib/nav-guard';
import { loadPref, savePref } from './lib/format';
import { connectionLabel, deviceDisplayName } from './lib/device-state';
import { t, useLang, type MsgKey } from './i18n';
import { DevicePage } from './pages/DevicePage';
import { ProfilesPage } from './pages/ProfilesPage';
import { SettingsPage } from './pages/SettingsPage';
import { AddDevicePage } from './pages/AddDevicePage';
import { MacrosPage } from './pages/MacrosPage';
import { LightingPage } from './pages/LightingPage';
import { BatteriesPage } from './pages/BatteriesPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { ProfilesPlusPage } from './pages/ProfilesPlusPage';
import { DiagnosticsPage } from './pages/DiagnosticsPage';
import { ProtocolEditorPage } from './pages/ProtocolEditorPage';
import { DeviceLibraryPage } from './features/catalog/DeviceLibraryPage';
import { AudioCaptureHost } from './features/ambient/AudioCaptureHost';

type ToolPage = 'library' | 'profilesplus' | 'macros' | 'lighting' | 'batteries' | 'integrations' | 'diagnostics' | 'protocol';
const TOOLS: Array<{ page: ToolPage; icon: IconName; label: MsgKey }> = [
  { page: 'library', icon: 'download', label: 'nav.library' },
  { page: 'profilesplus', icon: 'layers', label: 'nav.profilesPlus' },
  { page: 'macros', icon: 'sparkles', label: 'nav.macros' },
  { page: 'lighting', icon: 'bulb', label: 'nav.lighting' },
  { page: 'batteries', icon: 'battery', label: 'nav.batteries' },
  { page: 'integrations', icon: 'plug', label: 'nav.integrations' },
  { page: 'diagnostics', icon: 'rec', label: 'nav.diagnostics' },
  { page: 'protocol', icon: 'sliders', label: 'nav.protocolEditor' }
];

type Route = { page: 'device'; id: string | null } | { page: 'profiles' } | { page: 'settings' } | { page: 'add' } | { page: ToolPage };
const CAT_ICON: Record<DeviceCategory, IconName> = { headset: 'headset', mouse: 'mouse', keyboard: 'keyboard', microphone: 'mic' };
const catOf = (d: DeviceSummary): DeviceCategory => (isDeviceCategory(d.category) ? d.category : 'headset');

export function App() {
  useLang();
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [profiles, setProfiles] = useState<ProfileStoreData | null>(null);
  const [route, setRoute] = useState<Route>({ page: 'device', id: null });
  const [cat, setCatState] = useState<DeviceCategory>(() => loadPref<DeviceCategory>('category', 'headset'));
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const dialogs = useDialogs();

  useEffect(() => {
    Promise.all([api.invoke('devices:list'), api.invoke('settings:get'), api.invoke('profiles:get')])
      .then(([d, s, p]) => { setDevices(d); setSettings(s); setProfiles(p); setLoaded(true); })
      .catch((e: Error) => setFailed(e.message));
    const offs = [api.on('devices:changed', setDevices), api.on('settings:changed', setSettings), api.on('profiles:changed', setProfiles)];
    const offNav = api.on('app:navigate', (target) => setRoute({ page: target.page }));
    return () => { offs.forEach((o) => o()); offNav(); };
  }, []);

  const fg = useEvent('foreground:changed');
  const inCat = devices.filter((d) => catOf(d) === cat);
  const selected = route.page === 'device' ? inCat.find((d) => d.id === route.id) ?? inCat[0] ?? null : null;

  const guard = async () => !hasUnsavedChanges() || dialogs.confirm({
    title: t('dlg.discardTitle'), body: t('dlg.discardBody'), confirmLabel: t('dlg.discard'), danger: true
  });
  const go = async (r: Route) => {
    if (JSON.stringify(r) === JSON.stringify(route)) return;
    if (!(await guard())) return;
    setRoute(r);
  };
  const pickCat = async (c: DeviceCategory) => {
    if (c === cat && route.page === 'device') return;
    if (!(await guard())) return;
    setCatState(c);
    savePref('category', c);
    setRoute({ page: 'device', id: null });
  };

  return (
    <div className="app shell" data-testid={loaded ? 'app-ready' : undefined}>
      <header className="topbar">
        <div className="brand"><Logo /><span>Periphy</span></div>
        <nav className="cats" aria-label={t('nav.devices')}>
          {CATEGORY_ORDER.map((c) => {
            const n = devices.filter((d) => catOf(d) === c).length;
            const on = route.page === 'device' && c === cat;
            return (
              <button key={c} type="button" className={`cat ${on ? 'on' : ''} ${n ? '' : 'empty'}`} data-nav={`cat-${c}`}
                aria-current={on ? 'page' : undefined} onClick={() => void pickCat(c)}>
                <Icon name={CAT_ICON[c]} size={18} />
                <span>{t(`cat.${c}` as MsgKey)}</span>
                <span className="cat-count num" data-device-count={n}>{n}</span>
              </button>
            );
          })}
        </nav>
        <div className="top-actions">
          <button type="button" className={`top-btn add ${route.page === 'add' ? 'on' : ''}`} data-nav="add" onClick={() => void go({ page: 'add' })}>
            <Icon name="plus" size={17} /><span>{t('nav.add')}</span>
          </button>
          <button type="button" className={`top-btn ${route.page === 'profiles' ? 'on' : ''}`} data-nav="profiles" onClick={() => void go({ page: 'profiles' })}>
            <Icon name="layers" size={17} /><span>{t('nav.profiles')}</span>
          </button>
          <ToolsMenu current={route.page} onPick={(page) => void go({ page })} />
          <button type="button" className={`top-btn ${route.page === 'settings' ? 'on' : ''}`} data-nav="settings" onClick={() => void go({ page: 'settings' })}>
            <Icon name="gear" size={17} /><span>{t('nav.settings')}</span>
          </button>
        </div>
      </header>

      {route.page === 'device' && inCat.length > 1 && (
        <div className="switcher" role="tablist" aria-label={t(`cat.${cat}` as MsgKey)}>
          {inCat.map((d) => {
            const on = d.id === selected?.id;
            const s = d.status;
            return (
              <button key={d.id} type="button" role="tab" aria-selected={on} className={`dev-card ${on ? 'on' : ''}`} data-testid="device-item"
                onClick={() => void go({ page: 'device', id: d.id })}>
                <DeviceArt kind={d.imageKey} variant="thumb" dim={!s.connected} />
                <span className="dev-card-text">
                  <span className="dev-card-name">{deviceDisplayName(d)}</span>
                  <span className="dev-card-meta">
                    <span className={`dot ${s.connected ? 'on' : 'off'}`} aria-hidden="true" />
                    {d.mock ? t('dev.simulated') : s.connected ? connectionLabel(d) : t('bar.offline')}
                    {s.connected && s.battery !== null && <span className="num"> · {s.battery}%</span>}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
      {route.page === 'device' && inCat.length === 1 && <span hidden data-testid="device-item">{deviceDisplayName(inCat[0])}</span>}

      <main className="main" id="main">
        {failed && <div className="empty"><Icon name="warn" size={28} /><h1>{t('app.unreachable')}</h1><p className="lead">{failed}</p></div>}
        {!failed && route.page === 'device' && (selected && settings && profiles
          ? <DevicePage key={selected.id} device={selected} settings={settings} profiles={profiles}
              onOpenSettings={() => void go({ page: 'settings' })} onOpenProfiles={() => void go({ page: 'profiles' })} />
          : <EmptyState cat={cat} loaded={loaded} mockEnabled={!!settings?.mockDevices} onEnableMock={() => void api.invoke('settings:set', { mockDevices: true })} />)}
        {!failed && route.page === 'profiles' && profiles && settings && (
          <ProfilesPage profiles={profiles} devices={devices} foreground={fg} settings={settings} onOpenSettings={() => void go({ page: 'settings' })} />
        )}
        {!failed && route.page === 'settings' && settings && (
          <SettingsPage settings={settings} onNavigate={(page) => void go({ page })} />
        )}
        {!failed && route.page === 'add' && <AddDevicePage />}
        {!failed && route.page === 'library' && <DeviceLibraryPage />}
        {!failed && route.page === 'profilesplus' && profiles && <ProfilesPlusPage profiles={profiles} devices={devices} />}
        {!failed && route.page === 'macros' && <MacrosPage />}
        {!failed && route.page === 'lighting' && <LightingPage />}
        {!failed && route.page === 'batteries' && <BatteriesPage devices={devices} />}
        {!failed && route.page === 'integrations' && <IntegrationsPage />}
        {!failed && route.page === 'diagnostics' && <DiagnosticsPage />}
        {!failed && route.page === 'protocol' && <ProtocolEditorPage />}
      </main>
      {!failed && <AudioCaptureHost />}
    </div>
  );
}

/** One "Tools" button grouping the app-level feature pages, so the top bar stays tidy. */
function ToolsMenu({ current, onPick }: { current: string; onPick: (p: ToolPage) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const active = TOOLS.some((x) => x.page === current);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="tools-menu" ref={box}>
      <button type="button" className={`top-btn ${active ? 'on' : ''}`} data-nav="tools" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="tools" size={17} /><span>{t('nav.tools')}</span><Icon name="chevron" size={13} />
      </button>
      {open && (
        <div className="tools-pop" role="menu">
          {TOOLS.map((x) => (
            <button key={x.page} type="button" role="menuitem" className={`tools-item ${current === x.page ? 'on' : ''}`} data-nav={x.page}
              onClick={() => { setOpen(false); onPick(x.page); }}>
              <Icon name={x.icon} size={16} /><span>{t(x.label)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Logo() {
  // Same mark as build/icon.svg: a P core with four devices on an orbit.
  return (
    <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
      <defs>
        <linearGradient id="lg-logo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--accent-hi)" /><stop offset="1" stopColor="var(--accent)" /></linearGradient>
      </defs>
      <circle cx="13" cy="13" r="8.6" fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" />
      <circle cx="6.9" cy="6.9" r="1.9" fill="currentColor" />
      <circle cx="19.1" cy="6.9" r="1.9" fill="currentColor" />
      <circle cx="6.9" cy="19.1" r="1.9" fill="currentColor" />
      <circle cx="19.1" cy="19.1" r="1.9" fill="url(#lg-logo)" />
      <path d="M10.6 18.6V7.9h2.8a3.4 3.4 0 0 1 0 6.8h-2.8" fill="none" stroke="url(#lg-logo)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ART: Record<DeviceCategory, string> = { headset: 'headset-over-ear', mouse: 'mouse', keyboard: 'keyboard-tkl', microphone: 'mic-usb' };

function EmptyState({ cat, loaded, mockEnabled, onEnableMock }: { cat: DeviceCategory; loaded: boolean; mockEnabled: boolean; onEnableMock: () => void }) {
  return (
    <div className="empty hero-empty">
      <div className={`empty-art ${loaded ? '' : 'pulse'}`}><DeviceArt kind={ART[cat]} dim /></div>
      <h1>{loaded ? t('empty.title', { cat: t(`cat1.${cat}` as MsgKey) }) : t('empty.looking')}</h1>
      {loaded && (
        <>
          <p className="lead">{t('empty.lead')}</p>
          {cat === 'headset' && (
            <dl className="supported" aria-label={t('empty.supported')}>
              <div><dt>Arctis Nova 3X Wireless</dt><dd>{t('empty.full')}</dd></div>
              <div><dt>Razer Kraken V3 Pro</dt><dd>{t('empty.basic')}</dd></div>
            </dl>
          )}
          {!mockEnabled && <button type="button" className="btn primary" onClick={onEnableMock}>{t('empty.tryMock')}</button>}
        </>
      )}
    </div>
  );
}
