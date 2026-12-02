import type { DeviceStatus } from '../../../shared/types';
import { batteryView } from '../lib/device-state';
import { Icon } from './icons';

/**
 * Battery cell drawn as a 10-segment meter (the segment count follows batteryView's step), plus a
 * tabular percentage and a short state. `compact` is the sidebar version (cell + percentage only).
 */
export function BatteryGauge({ status, compact }: { status: DeviceStatus; compact?: boolean }) {
  const v = batteryView(status);
  const pct = /^(\d+)%/.exec(v.text)?.[1];
  const state = v.text.replace(/^\d+%\s*/, '');
  return (
    <span className={`battery tone-${v.tone} ${compact ? 'compact' : ''}`} title={v.text}>
      {v.step === null
        ? <Icon name={status.connected ? 'info' : 'unlink'} size={compact ? 13 : 15} className="battery-alert" />
        : (
          <span className="cell" aria-hidden="true">
            <span className="cell-body">
              {Array.from({ length: 10 }, (_, i) => <span key={i} className={`seg ${i < (v.step ?? 0) ? 'on' : ''}`} />)}
            </span>
            <span className="cell-nub" />
            {v.charging && <Icon name="bolt" size={compact ? 10 : 12} className="cell-bolt" />}
          </span>
        )}
      {compact
        ? <><span className="battery-pct num" aria-hidden="true">{pct ? `${pct}%` : ''}</span><span className="sr-only">{v.text}</span></>
        : (
          <span className="battery-text">
            {pct && <span className="battery-pct num">{pct}<span className="unit">%</span></span>}
            <span className="battery-state">{pct ? state.toLowerCase() : v.text}</span>
          </span>
        )}
    </span>
  );
}
