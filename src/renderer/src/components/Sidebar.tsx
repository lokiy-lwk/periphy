import type { DeviceSummary } from '../../../shared/types';
import { connectionLabel, deviceDisplayName } from '../lib/device-state';
import { BatteryGauge } from './BatteryGauge';
import { Icon } from './icons';

export type Route = { page: 'device'; id: string | null } | { page: 'profiles' } | { page: 'settings' };

interface Props {
  devices: DeviceSummary[];
  route: Route;
  selectedId: string | null;
  onNavigate: (r: Route) => void;
}

export function Sidebar({ devices, route, selectedId, onNavigate }: Props) {
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand">
        <Logo />
        <span className="brand-name">Periphy</span>
      </div>
      <div className="side-label" id="side-headsets">Headsets</div>
      <ul className="device-list" aria-labelledby="side-headsets">
        {devices.length === 0 && <li className="side-empty"><span className="led idle" aria-hidden="true" /> Waiting for a headset</li>}
        {devices.map((d) => {
          const active = route.page === 'device' && selectedId === d.id;
          const state = d.status.connected ? 'on' : d.status.connection === 'offline' ? 'alert' : 'off';
          return (
            <li key={d.id}>
              <button
                data-testid="device-item"
                className={`device-item ${active ? 'active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate({ page: 'device', id: d.id })}
              >
                <span className="device-name">{deviceDisplayName(d)}</span>
                <span className="device-sub">
                  <span className={`led ${state}`} aria-hidden="true" />
                  <span className="device-conn" title={d.mock ? `Simulated · ${connectionLabel(d)}` : connectionLabel(d)}>
                    {d.mock && d.status.connected ? 'Simulated' : connectionLabel(d)}
                  </span>
                  {d.status.connected && d.status.battery !== null && <BatteryGauge status={d.status} compact />}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="side-spacer" />
      <div className="side-nav">
        <button data-nav="profiles" className={`side-link ${route.page === 'profiles' ? 'active' : ''}`} aria-current={route.page === 'profiles' ? 'page' : undefined} onClick={() => onNavigate({ page: 'profiles' })}>
          <Icon name="layers" /> Profiles
        </button>
        <button data-nav="settings" className={`side-link ${route.page === 'settings' ? 'active' : ''}`} aria-current={route.page === 'settings' ? 'page' : undefined} onClick={() => onNavigate({ page: 'settings' })}>
          <Icon name="gear" /> App settings
        </button>
      </div>
    </nav>
  );
}

function Logo() {
  // Original mark: a rotary control seen from above, pointer at "two o'clock".
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" className="logo">
      <circle cx="11" cy="11" r="9.25" fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".9" />
      <circle cx="11" cy="11" r="5" fill="currentColor" opacity=".16" />
      <path d="M11 11 15.6 6.4" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="11" cy="11" r="1.6" fill="var(--accent)" />
    </svg>
  );
}
