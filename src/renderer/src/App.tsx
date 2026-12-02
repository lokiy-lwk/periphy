import { useEffect, useRef, useState } from 'react';
import type { AppSettings, DeviceSummary, ProfileStoreData } from '../../shared/types';
import { api, useEvent } from './api';
import { useDialogs } from './components/Dialogs';
import { Icon } from './components/icons';
import { DeviceArt } from './components/art/DeviceArt';
import { Sidebar, Logo } from './components/Sidebar';
import { StatePanel } from './components/ui';
import { hasUnsavedChanges } from './lib/nav-guard';
import { loadPref, savePref } from './lib/format';
import type { NavPage, Route } from './lib/routes';
import { t, useLang, type MsgKey } from './i18n';
import { DevicePage } from './pages/DevicePage';
import { ProfilesPage } from './pages/ProfilesPage';
import { SettingsPage } from './pages/SettingsPage';
import { AddDevicePage } from './pages/AddDevicePage';
import { LightingPage } from './pages/LightingPage';
import { BatteriesPage } from './pages/BatteriesPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { ProfilesPlusPage } from './pages/ProfilesPlusPage';
import { DiagnosticsPage } from './pages/DiagnosticsPage';
import { ProtocolEditorPage } from './pages/ProtocolEditorPage';
import { DeviceLibraryPage } from './features/catalog/DeviceLibraryPage';
import { AudioCaptureHost } from './features/ambient/AudioCaptureHost';

const PAGE_TITLE: Record<string, MsgKey> = {
  device: 'nav.devices', profiles: 'nav.profiles', settings: 'nav.settings', add: 'nav.add',
  library: 'nav.library', profilesplus: 'nav.profilesPlus', lighting: 'nav.lighting',
  batteries: 'nav.batteries', integrations: 'nav.integrations', diagnostics: 'nav.diagnostics', protocol: 'nav.protocolEditor'
};

export function App() {
  useLang();
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [profiles, setProfiles] = useState<ProfileStoreData | null>(null);
  const [route, setRoute] = useState<Route>(() => ({ page: 'device', id: loadPref<string | null>('selectedDevice', null) }));
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [settingsFocus, setSettingsFocus] = useState<string | null>(null);
  const dialogs = useDialogs();
  const goRef = useRef<(r: Route) => void>(() => {});

  useEffect(() => {
    Promise.all([api.invoke('devices:list'), api.invoke('settings:get'), api.invoke('profiles:get')])
      .then(([d, s, p]) => { setDevices(d); setSettings(s); setProfiles(p); setLoaded(true); })
      .catch((e: Error) => setFailed(e.message));
    const offs = [api.on('devices:changed', setDevices), api.on('settings:changed', setSettings), api.on('profiles:changed', setProfiles)];
    const offNav = api.on('app:navigate', (target) => goRef.current({ page: target.page }));
    return () => { offs.forEach((o) => o()); offNav(); };
  }, []);

  // The narrow-window navigation is a modal drawer: focus moves inside, Tab stays inside,
  // Escape closes it, and closing restores focus to whatever opened it.
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!navOpen) return;
    const sidebar = document.getElementById('app-sidebar');
    if (!sidebar) return;
    const previous = document.activeElement;
    const focusables = () => [...sidebar.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
    )].filter((el) => el.offsetParent !== null);
    (sidebar.querySelector<HTMLElement>('.side-close') ?? focusables()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
        e.preventDefault();
        setNavOpen(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const f = focusables();
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (previous instanceof HTMLElement && document.contains(previous)) previous.focus();
      else menuButton.current?.focus();
    };
  }, [navOpen]);
  useEffect(() => { setNavOpen(false); }, [route]);
  useEffect(() => { if (route.page !== 'settings') setSettingsFocus(null); }, [route.page]);
  useEffect(() => {
    document.title = `${t(PAGE_TITLE[route.page] ?? 'nav.devices')} · Periphy`;
    // Deep links inside Settings focus their own section heading.
    if (route.page === 'settings' && settingsFocus) return;
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [route, settingsFocus]);

  const fg = useEvent('foreground:changed');
  const selected = route.page === 'device' ? devices.find((d) => d.id === route.id) ?? devices[0] ?? null : null;
  const activeId = route.page === 'device' ? selected?.id ?? null : null;

  const guard = async () => !hasUnsavedChanges() || dialogs.confirm({
    title: t('dlg.discardTitle'), body: t('dlg.discardBody'), confirmLabel: t('dlg.discard'), danger: true
  });
  const go = async (r: Route) => {
    if (JSON.stringify(r) === JSON.stringify(route)) return;
    if (!(await guard())) return;
    setRoute(r);
  };
  goRef.current = (r) => { void go(r); };
  const navigate = (page: NavPage) => { setSettingsFocus(null); void go({ page }); };
  const openSettings = (section?: string) => { setSettingsFocus(section ?? null); void go({ page: 'settings' }); };
  const pickDevice = async (id: string) => {
    if (route.page === 'device' && selected?.id === id) return;
    if (!(await guard())) return;
    savePref('selectedDevice', id);
    setRoute({ page: 'device', id });
  };

  return (
    <div className={`app shell ${navOpen ? 'nav-open' : ''}`} data-testid={loaded ? 'app-ready' : undefined}>
      <a className="skip-link" href="#main">{t('app.skip')}</a>
      <Sidebar
        devices={devices}
        currentPage={route.page}
        selectedId={activeId}
        onNavigate={navigate}
        onPickDevice={(id) => void pickDevice(id)}
        onClose={() => setNavOpen(false)}
      />
      {navOpen && <button type="button" className="nav-scrim" aria-label={t('nav.closeMenu')} onClick={() => setNavOpen(false)} />}

      <div className="shell-body" aria-hidden={navOpen ? true : undefined}>
        <header className="mobile-bar">
          <button ref={menuButton} type="button" className="icon-btn mobile-menu" aria-label={t('nav.menu')} aria-expanded={navOpen} aria-controls="app-sidebar" onClick={() => setNavOpen(true)}>
            <Icon name="menu" size={20} />
          </button>
          <span className="mobile-brand"><Logo size={22} /><span>Periphy</span></span>
        </header>

        <main className="main" id="main" tabIndex={-1}>
          {failed && (
            <div className="page-scroll">
              <div className="page-inner narrow">
                <StatePanel tone="danger" icon="unlink" title={t('app.unreachable')}
                  body={<>{failed}<br />{t('state.reloadHint')}</>}
                  actions={<button type="button" className="btn primary" onClick={() => window.location.reload()}>{t('state.reload')}</button>} />
              </div>
            </div>
          )}

          {!failed && !loaded && (
            <div className="page-scroll">
              <div className="page-inner narrow">
                <StatePanel tone="loading" icon="refresh" title={t('common.loading')} body={t('empty.looking')} />
              </div>
            </div>
          )}

          {!failed && loaded && route.page === 'device' && (selected && settings && profiles
            ? <DevicePage key={selected.id} device={selected} settings={settings} profiles={profiles}
                onOpenSettings={() => void go({ page: 'settings' })} onOpenProfiles={() => void go({ page: 'profiles' })} />
            : <EmptyState mockEnabled={!!settings?.mockDevices} onEnableMock={() => void api.invoke('settings:set', { mockDevices: true })} onAdd={() => void go({ page: 'add' })} />)}
          {!failed && loaded && route.page === 'profiles' && profiles && settings && (
            <ProfilesPage profiles={profiles} devices={devices} foreground={fg} settings={settings} onOpenSettings={() => void go({ page: 'settings' })} />
          )}
          {!failed && loaded && route.page === 'settings' && settings && (
            <SettingsPage settings={settings} focusSection={settingsFocus} onNavigate={(page) => void go({ page })} />
          )}
          {!failed && loaded && route.page === 'add' && <AddDevicePage onOpenSettings={openSettings} />}
          {!failed && loaded && route.page === 'library' && <DeviceLibraryPage />}
          {!failed && loaded && route.page === 'profilesplus' && profiles && <ProfilesPlusPage profiles={profiles} devices={devices} />}
          {!failed && loaded && route.page === 'lighting' && <LightingPage />}
          {!failed && loaded && route.page === 'batteries' && <BatteriesPage devices={devices} />}
          {!failed && loaded && route.page === 'integrations' && <IntegrationsPage />}
          {!failed && loaded && route.page === 'diagnostics' && <DiagnosticsPage />}
          {!failed && loaded && route.page === 'protocol' && <ProtocolEditorPage />}
        </main>
      </div>
      {!failed && <AudioCaptureHost />}
    </div>
  );
}

function EmptyState({ mockEnabled, onEnableMock, onAdd }: { mockEnabled: boolean; onEnableMock: () => void; onAdd: () => void }) {
  return (
    <div className="page-scroll">
      <div className="empty hero-empty">
        <div className="empty-art"><DeviceArt kind="mouse" dim /></div>
        <h1>{t('empty.titleAny')}</h1>
        <p className="lead">{t('empty.lead')}</p>
        <div className="empty-actions">
          {!mockEnabled && <button type="button" className="btn" onClick={onEnableMock}>{t('empty.tryMock')}</button>}
          <button type="button" className="btn primary" onClick={onAdd}>{t('nav.add')}</button>
        </div>
      </div>
    </div>
  );
}
