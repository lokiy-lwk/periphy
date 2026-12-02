import { useId } from 'react';
import type { DeviceSummary } from '../../../shared/types';
import type { NavPage } from '../lib/routes';
import { t, type MsgKey } from '../i18n';
import { DeviceList } from './DeviceList';
import { Icon, type IconName } from './icons';

interface Props {
  devices: DeviceSummary[];
  currentPage: string;
  selectedId: string | null;
  onNavigate: (page: NavPage) => void;
  onPickDevice: (id: string) => void;
  onClose: () => void;
}

const WORKSPACE: Array<{ page: NavPage; icon: IconName; label: MsgKey }> = [
  { page: 'profiles', icon: 'layers', label: 'nav.profiles' },
  { page: 'profilesplus', icon: 'gamepad', label: 'nav.profilesPlus' },
  { page: 'library', icon: 'download', label: 'nav.library' },
  { page: 'lighting', icon: 'bulb', label: 'nav.lighting' },
  { page: 'batteries', icon: 'battery', label: 'nav.batteries' },
  { page: 'integrations', icon: 'plug', label: 'nav.integrations' }
];

export function Sidebar({ devices, currentPage, selectedId, onNavigate, onPickDevice, onClose }: Props) {
  const settingsActive = currentPage === 'settings' || currentPage === 'diagnostics' || currentPage === 'protocol';
  return (
    <aside className="sidebar" id="app-sidebar" aria-label={t('nav.primary')}>
      <div className="side-brand">
        <span className="brand-mark"><Logo /></span>
        <span className="brand-text">
          <span className="brand-name">Periphy</span>
          <span className="brand-sub">{t('nav.appTagline')}</span>
        </span>
        <button type="button" className="icon-btn side-close" aria-label={t('nav.closeMenu')} onClick={onClose}>
          <Icon name="x" size={18} />
        </button>
      </div>

      <div className="side-devices">
        <DeviceList devices={devices} selectedId={selectedId} onSelect={onPickDevice} />
        <button type="button" className={`side-add ${currentPage === 'add' ? 'on' : ''}`} data-nav="add" onClick={() => onNavigate('add')}>
          <Icon name="plus" size={16} />
          <span>{t('nav.add')}</span>
        </button>
      </div>

      <nav className="side-nav" aria-label={t('nav.workspace')}>
        <div className="side-group">
          <p className="side-group-label">{t('nav.workspace')}</p>
          {WORKSPACE.map((item) => (
            <button key={item.page} type="button" data-nav={item.page}
              className={`side-link ${currentPage === item.page ? 'active' : ''}`}
              aria-current={currentPage === item.page ? 'page' : undefined}
              onClick={() => onNavigate(item.page)}>
              <Icon name={item.icon} size={17} />
              <span>{t(item.label)}</span>
            </button>
          ))}
        </div>
        <div className="side-group">
          <p className="side-group-label">{t('nav.system')}</p>
          <button type="button" data-nav="settings"
            className={`side-link ${settingsActive ? 'active' : ''}`}
            aria-current={settingsActive ? 'page' : undefined}
            onClick={() => onNavigate('settings')}>
            <Icon name="gear" size={17} />
            <span>{t('nav.settings')}</span>
          </button>
        </div>
      </nav>
    </aside>
  );
}

/** Original mark: a P core with four devices on an orbit (same as the build icon). */
export function Logo({ size = 26 }: { size?: number }) {
  const gradientId = `logo-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--accent-hi)" /><stop offset="1" stopColor="var(--accent)" /></linearGradient>
      </defs>
      <circle cx="13" cy="13" r="8.6" fill="none" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" />
      <circle cx="6.9" cy="6.9" r="1.9" fill="currentColor" />
      <circle cx="19.1" cy="6.9" r="1.9" fill="currentColor" />
      <circle cx="6.9" cy="19.1" r="1.9" fill="currentColor" />
      <circle cx="19.1" cy="19.1" r="1.9" fill={`url(#${gradientId})`} />
      <path d="M10.6 18.6V7.9h2.8a3.4 3.4 0 0 1 0 6.8h-2.8" fill="none" stroke={`url(#${gradientId})`} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
