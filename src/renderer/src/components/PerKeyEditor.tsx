// Per-key lighting editor: a real ANSI keyboard with labelled keys. Click or drag to paint with the
// brush colour, Alt+click to pick a key's colour, quick buttons for common groups. The new value is
// sent once per stroke (on pointer up), not on every key.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ColorZonesValue, SettingDescriptor, SettingValue } from '../../../shared/types';
import { isColorZones } from '../../../shared/categories';
import { t } from '../i18n';
import { KEY_GROUPS, boardKeys } from './art/keyboard-layout';
import './perkey.css';

const PALETTE = ['#ff375f', '#ff9f0a', '#ffd60a', '#30d158', '#64d2ff', '#5e5ce6', '#bf5af2', '#ffffff'];

export function PerKeyEditor({ d, value, onChange }: { d: SettingDescriptor; value: SettingValue | undefined; onChange: (v: SettingValue) => void }) {
  const board = d.zones?.board ?? 'tkl';
  const fill = d.zones?.fill ?? '#5e5ce6';
  const keys = useMemo(() => boardKeys(board), [board]);
  const width = Math.max(...keys.map((k) => k.x + k.w));
  const height = Math.max(...keys.map((k) => k.y + (k.h ?? 1)));
  const committed: ColorZonesValue = isColorZones(value) ? value : isColorZones(d.default) ? d.default : { zones: {} };
  const [paint, setPaint] = useState<Record<string, string>>(committed.zones);
  const [brush, setBrush] = useState(PALETTE[0]);
  const painting = useRef(false);
  const latest = useRef(paint);
  latest.current = paint;

  // Follow outside changes (profile switch, reset) when not in the middle of a stroke.
  const committedKey = JSON.stringify(committed.zones);
  useEffect(() => { if (!painting.current) setPaint(committed.zones); }, [committedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const colorOf = (id: string) => paint[id] ?? fill;
  const commit = (zones: Record<string, string>) => onChange({ zones });
  const set = (ids: string[], color: string, now = false) => {
    const next = { ...latest.current };
    for (const id of ids) next[id] = color;
    setPaint(next);
    latest.current = next;
    if (now) commit(next);
  };

  useEffect(() => {
    const up = () => { if (painting.current) { painting.current = false; commit(latest.current); } };
    window.addEventListener('pointerup', up);
    return () => window.removeEventListener('pointerup', up);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="perkey" role="group" aria-label={d.label}>
      <div className="perkey-tools">
        <label className="perkey-brush" title={t('perkey.brush')}>
          <input type="color" value={brush} onChange={(e) => setBrush(e.target.value)} aria-label={t('perkey.brush')} />
          <span className="perkey-swatch" style={{ background: brush }} aria-hidden="true" />
          <span className="num">{brush.toUpperCase()}</span>
        </label>
        <div className="perkey-palette" role="radiogroup" aria-label={t('perkey.palette')}>
          {PALETTE.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={brush === c} className={`perkey-dot ${brush === c ? 'on' : ''}`}
              style={{ background: c }} aria-label={c} onClick={() => setBrush(c)} />
          ))}
        </div>
        <div className="perkey-actions">
          <button type="button" className="btn small" onClick={() => set(keys.map((k) => k.id), brush, true)}>{t('perkey.fillAll')}</button>
          <button type="button" className="btn small" onClick={() => set(KEY_GROUPS.wasd, brush, true)}>WASD</button>
          <button type="button" className="btn small" onClick={() => set(KEY_GROUPS.fn, brush, true)}>F1–F12</button>
          <button type="button" className="btn small" onClick={() => set(KEY_GROUPS.arrows, brush, true)}>{t('perkey.arrows')}</button>
          <button type="button" className="btn small" onClick={() => { setPaint({}); latest.current = {}; commit({}); }}>{t('perkey.reset')}</button>
        </div>
      </div>
      <div className="perkey-board" style={{ ['--cols' as string]: width, ['--rows' as string]: height }}
        onPointerLeave={() => undefined}>
        {keys.map((k) => {
          const c = colorOf(k.id);
          return (
            <button key={k.id} type="button" className="perkey-key"
              style={{ ['--x' as string]: k.x, ['--y' as string]: k.y, ['--w' as string]: k.w, ['--h' as string]: k.h ?? 1, ['--key' as string]: c }}
              aria-label={`${k.label || k.id}: ${c}`}
              onPointerDown={(e) => {
                e.preventDefault();
                if (e.altKey) { setBrush(c); return; }
                painting.current = true;
                set([k.id], brush);
              }}
              onPointerEnter={() => { if (painting.current) set([k.id], brush); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); set([k.id], brush, true); } }}>
              <span className="perkey-label">{k.label}</span>
            </button>
          );
        })}
      </div>
      <p className="row-desc">{t('perkey.hint')}</p>
    </div>
  );
}
