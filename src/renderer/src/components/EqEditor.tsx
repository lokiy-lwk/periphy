// Parametric EQ: channel tabs (2.4 GHz / Bluetooth), preset picker and menu
// (new / duplicate / rename / delete), the response graph with draggable band
// handles and a hover readout, the band strip, and a knob inspector for the
// selected band.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EqBand, EqCapabilities, EqPreset, EqState, FilterType, SettingDescriptor, SettingValue } from '../../../shared/types';
import { api } from '../api';
import { bandResponseDb, gainUsed, logFreqs } from '../lib/eq-math';
import { clamp, fmtDb, fmtHz, roundTo, sameValue, uniqueName } from '../lib/format';
import { useDialogs } from './Dialogs';
import { Icon } from './icons';
import { t, useLang } from '../i18n';
import { PresetPicker } from './PresetPicker';
import { Badges } from './SettingControl';
import { Knob, Select, Switch } from './ui';

export const typeLabel = (ty: FilterType): string => t(`eq.type.${ty}` as 'eq.type.peaking');
const typeAbbr = (ty: FilterType): string => t(`eq.abbr.${ty}` as 'eq.abbr.peaking');

const PRESET_NAME_MAX = 40;
const PAD_L = 10, PAD_R = 44, PAD_T = 12, PAD_B = 26;
const F_MIN = 50 / 3, F_MAX = 24000;
const FREQS = logFreqs(F_MIN, F_MAX, 420);
const LABEL_F = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const MAJOR_F = new Set([100, 1000, 10000]);
const MINOR_F = [20, 30, 40, 50, 60, 70, 80, 90, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 20000];

interface Props {
  model: string;
  slots: SettingDescriptor[];
  activeSlot: string;
  onSlotChange: (key: string) => void;
  values: Record<string, SettingValue>;
  userPresets: EqPreset[];
  heldBack: (d: SettingDescriptor) => boolean;
  onChange: (key: string, eq: EqState) => void;
}

export function normalizeBand(b: EqBand, caps: EqCapabilities): EqBand {
  return {
    enabled: b.enabled,
    type: caps.filterTypes.includes(b.type) ? b.type : 'peaking',
    frequency: clamp(Math.round(b.frequency), caps.minFreq, caps.maxFreq),
    gain: +clamp(roundTo(b.gain, caps.gainStep), caps.minGain, caps.maxGain).toFixed(1),
    q: +clamp(b.q, caps.minQ, caps.maxQ).toFixed(3)
  };
}

function flatBands(caps: EqCapabilities): EqBand[] {
  return caps.defaultFrequencies.slice(0, caps.bandCount).map((frequency) => ({ enabled: true, type: 'peaking', frequency, gain: 0, q: caps.defaultQ }));
}

/** Fit a preset to the device: clamp every value and pad/truncate to bandCount. */
export function presetBands(p: EqPreset, caps: EqCapabilities): EqBand[] {
  const flat = flatBands(caps);
  return Array.from({ length: caps.bandCount }, (_, i) => {
    const b = p.bands[i];
    return b ? normalizeBand(b, caps) : { ...(flat[i] ?? flat[flat.length - 1]), enabled: false };
  });
}

export function EqEditor({ model, slots, activeSlot, onSlotChange, values, userPresets, heldBack, onChange }: Props) {
  const slot = slots.find((s) => s.key === activeSlot) ?? slots[0];
  const caps = slot.eq!;
  const eq = (values[slot.key] ?? slot.default) as EqState;
  const [sel, setSel] = useState(0);
  const [builtIns, setBuiltIns] = useState<EqPreset[]>([]);
  const [gameCount, setGameCount] = useState(0);
  const dialogs = useDialogs();
  useLang();
  const titleId = useId();

  useEffect(() => {
    let live = true;
    void api.invoke('eq:presets', model).then((r) => {
      if (!live) return;
      setBuiltIns(r.presets.filter((p) => p.builtIn));
      setGameCount(r.gameCount);
    });
    return () => { live = false; };
  }, [model]);

  const customs = userPresets;
  const custom = customs.find((p) => p.id === eq.presetId);
  const modified = !!custom && !sameValue(presetBands(custom, caps), eq.bands);
  const flatPreset: EqPreset = builtIns.find((p) => /^flat$/i.test(p.name)) ?? { id: 'flat', name: 'Flat', builtIn: true, bands: flatBands(caps) };

  const commit = (next: EqState) => onChange(slot.key, next);
  const apply = (p: EqPreset) => commit({ presetId: p.id, name: p.name, bands: presetBands(p, caps), preamp: p.preamp });

  const editBands = (bands: EqBand[]) => {
    if (custom) { commit({ ...eq, bands }); return; }
    const name = eq.presetId ? t('eq.edited', { name: eq.name }).slice(0, PRESET_NAME_MAX) : eq.name || t('eq.custom');
    commit({ ...eq, presetId: null, name, bands });
  };
  const editBand = (i: number, patch: Partial<EqBand>) =>
    editBands(eq.bands.map((b, j) => (j === i ? normalizeBand({ ...b, ...patch }, caps) : b)));

  const customNames = customs.map((p) => p.name);
  const nameRules = (exceptId?: string) => (v: string) =>
    customs.some((p) => p.id !== exceptId && p.name.toLowerCase() === v.toLowerCase()) ? t('eq.nameTaken') : null;

  const savePreset = async (preset: EqPreset): Promise<EqPreset | undefined> => {
    const list = await api.invoke('eq:savePreset', model, preset);
    return preset.id ? list.find((p) => p.id === preset.id) : list.find((p) => !customs.some((c) => c.id === p.id)) ?? list.find((p) => p.name === preset.name);
  };

  const actions = {
    add: async () => {
      const name = await dialogs.prompt({ title: t('eq.newTitle'), label: t('eq.presetName'), initial: uniqueName(t('eq.presetN', { n: customs.length + 1 }), customNames), maxLength: PRESET_NAME_MAX, validate: nameRules(), confirmLabel: t('eq.create') });
      if (!name) return;
      const p = await savePreset({ id: '', name, builtIn: false, bands: flatBands(caps), category: 'Custom' });
      if (p) apply(p);
    },
    duplicate: async () => {
      const base = eq.name.replace(/\s*\(edited\)$/, '');
      const name = await dialogs.prompt({ title: t('eq.dupTitle'), label: t('eq.copyName'), initial: uniqueName(t('eq.copySuffix', { name: base }), customNames), maxLength: PRESET_NAME_MAX, validate: nameRules(), confirmLabel: t('eq.dup') });
      if (!name) return;
      const p = await savePreset({ id: '', name, builtIn: false, bands: eq.bands, preamp: eq.preamp, category: 'Custom' });
      if (p) apply(p);
    },
    rename: async () => {
      if (!custom) return;
      const name = await dialogs.prompt({ title: t('eq.renameTitle'), label: t('eq.presetName'), initial: custom.name, maxLength: PRESET_NAME_MAX, validate: nameRules(custom.id), confirmLabel: t('eq.rename') });
      if (!name || name === custom.name) return;
      await savePreset({ ...custom, name });
      commit({ ...eq, name });
    },
    remove: async () => {
      if (!custom) return;
      const ok = await dialogs.confirm({ title: t('eq.deleteTitle'), body: t('eq.deleteBody', { name: custom.name }), confirmLabel: t('eq.delete'), danger: true });
      if (!ok) return;
      await api.invoke('eq:deletePreset', model, custom.id);
      apply(flatPreset);
    }
  };

  const status = modified ? t('eq.modified') : eq.presetId ? undefined : t('eq.unsaved');
  const held = heldBack(slot);

  return (
    <section className="eq" aria-labelledby={titleId}>
      <div className="eq-head">
        <h2 id={titleId}>{t('eq.title')}</h2>
        {slots.length > 1 && (
          <div className="segmented" role="tablist" aria-label={t('eq.channel')}>
            {slots.map((s) => (
              <button key={s.key} type="button" role="tab" aria-selected={s.key === slot.key} className={s.key === slot.key ? 'active' : ''}
                onClick={() => onSlotChange(s.key)}>
                {s.label}
              </button>
            ))}
          </div>
        )}
        <Badges d={slot} heldBack={held} />
        <div className="eq-presets">
          <PresetPicker model={model} builtIns={builtIns} customs={customs} gameCount={gameCount}
            currentId={eq.presetId} currentName={eq.name || t('eq.custom')} status={status} onApply={apply} />
          <PresetMenu canEditCustom={!!custom} onAdd={actions.add} onDuplicate={actions.duplicate} onRename={actions.rename} onDelete={actions.remove} />
        </div>
      </div>
      {slot.description && slot.stubbed && <p className="eq-note"><Icon name="info" size={13} /> {slot.description}</p>}
      {modified && <p className="eq-note">{t('eq.editNote', { name: custom!.name })}</p>}

      <EqGraph bands={eq.bands} caps={caps} selected={sel} onSelect={setSel} onEdit={editBand} />

      <div className="band-console">
        <BandStrip bands={eq.bands} selected={sel} onSelect={setSel} />
        {eq.bands[sel] && (
          <BandInspector index={sel} band={eq.bands[sel]} caps={caps} onEdit={(p) => editBand(sel, p)}
            onReset={() => editBand(sel, { ...(flatBands(caps)[sel] ?? {}), enabled: true })}
            onFlatten={() => apply(flatPreset)} />
        )}
      </div>
    </section>
  );
}

/* ------------------------------ preset menu ------------------------------ */

function PresetMenu({ canEditCustom, onAdd, onDuplicate, onRename, onDelete }: {
  canEditCustom: boolean; onAdd: () => void; onDuplicate: () => void; onRename: () => void; onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const items = [
    { label: t('eq.menuNew'), icon: 'plus' as const, run: onAdd, enabled: true },
    { label: t('eq.menuDup'), icon: 'copy' as const, run: onDuplicate, enabled: true },
    { label: t('eq.menuRename'), icon: 'pencil' as const, run: onRename, enabled: canEditCustom },
    { label: t('eq.menuDelete'), icon: 'trash' as const, run: onDelete, enabled: canEditCustom, danger: true }
  ];
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    root.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    if (e.key === 'Escape' || e.key === 'Tab') { setOpen(false); if (e.key === 'Escape') btn.current?.focus(); }
  };

  return (
    <div className="menu-wrap" ref={root} onKeyDown={onKey}>
      <button ref={btn} type="button" className="icon-btn boxed" aria-label={t('eq.options')} title={t('eq.options')}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(!open)}>
        <Icon name="dots" size={16} />
      </button>
      {open && (
        <div className="menu pop" role="menu" id={menuId} aria-label={t('eq.options')}>
          {items.map((it) => (
            <button key={it.label} type="button" role="menuitem" disabled={!it.enabled} className={it.danger ? 'danger' : ''}
              title={!it.enabled ? t('eq.ownOnly') : undefined}
              onClick={() => { setOpen(false); btn.current?.focus(); it.run(); }}>
              <Icon name={it.icon} size={15} /> {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ graph ------------------------------ */

function useWidth<T extends HTMLElement>(): [React.RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function EqGraph({ bands, caps, selected, onSelect, onEdit }: {
  bands: EqBand[]; caps: EqCapabilities; selected: number;
  onSelect: (i: number) => void; onEdit: (i: number, p: Partial<EqBand>) => void;
}) {
  const [wrap, measured] = useWidth<HTMLDivElement>();
  const W = Math.max(320, measured || 900);
  const H = Math.round(clamp(W * 0.27, 208, 300));
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ px: number; py: number } | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const gMax = caps.maxGain + 1.5, gMin = caps.minGain - 1.5;
  const lx0 = Math.log10(F_MIN), lx1 = Math.log10(F_MAX);
  const plotW = W - PAD_L - PAD_R, plotH = H - PAD_T - PAD_B;
  const x = (f: number) => PAD_L + ((Math.log10(f) - lx0) / (lx1 - lx0)) * plotW;
  const y = (g: number) => PAD_T + ((gMax - clamp(g, gMin, gMax)) / (gMax - gMin)) * plotH;
  const fx = (px: number) => Math.pow(10, lx0 + ((px - PAD_L) / plotW) * (lx1 - lx0));
  const gy = (py: number) => gMax - ((py - PAD_T) / plotH) * (gMax - gMin);

  const key = JSON.stringify(bands);
  const perBand = useMemo(() => bands.map((b) => FREQS.map((f) => bandResponseDb(b, f))), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = FREQS.map((_, i) => perBand.reduce((a, c) => a + c[i], 0));
  const toPath = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(FREQS[i]).toFixed(1)},${y(v).toFixed(1)}`).join('');
  // Per-band strokes are drawn only where the band does something, so they never re-trace the 0 dB line.
  const toSpan = (vals: number[]) => {
    let d = '', pen = false;
    vals.forEach((v, i) => {
      if (Math.abs(v) < 0.05) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(FREQS[i]).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const closeTo0 = `L${x(F_MAX).toFixed(1)},${y(0).toFixed(1)}L${x(F_MIN).toFixed(1)},${y(0).toFixed(1)}Z`;
  const path = toPath(total);
  const sel = bands[selected];
  const active = (b: EqBand) => b.enabled && (!gainUsed(b.type) || Math.abs(b.gain) >= 0.05);

  const toLocal = (e: React.PointerEvent | React.MouseEvent) => {
    const r = svg.current!.getBoundingClientRect();
    return { px: ((e.clientX - r.left) / r.width) * W, py: ((e.clientY - r.top) / r.height) * H };
  };

  // dB grid: a line every 3 dB, a label every 6 dB.
  const gridG: number[] = [];
  for (let g = Math.ceil(caps.minGain / 3) * 3; g <= caps.maxGain; g += 3) gridG.push(g);

  const onMarkerKey = (i: number, b: EqBand) => (e: React.KeyboardEvent) => {
    const fine = e.shiftKey;
    let patch: Partial<EqBand> | null = null;
    switch (e.key) {
      case 'ArrowLeft': patch = { frequency: b.frequency / Math.pow(2, fine ? 1 / 24 : 1 / 6) }; break;
      case 'ArrowRight': patch = { frequency: Math.max(b.frequency + 1, b.frequency * Math.pow(2, fine ? 1 / 24 : 1 / 6)) }; break;
      case 'ArrowUp': if (gainUsed(b.type)) patch = { gain: b.gain + (fine ? 0.1 : 0.5) }; break;
      case 'ArrowDown': if (gainUsed(b.type)) patch = { gain: b.gain - (fine ? 0.1 : 0.5) }; break;
      case 'PageUp': patch = { q: b.q * 1.1 }; break;
      case 'PageDown': patch = { q: b.q / 1.1 }; break;
      case 'Delete': case 'Backspace': patch = { enabled: false }; break;
    }
    if (patch) { e.preventDefault(); onEdit(i, patch); }
  };

  // Hover readout: frequency under the pointer and the curve's level there.
  const inPlot = hover && hover.px >= PAD_L && hover.px <= W - PAD_R && hover.py >= PAD_T && hover.py <= H - PAD_B;
  const hf = inPlot ? fx(hover!.px) : 0;
  const hdb = inPlot ? bands.reduce((a, b) => a + bandResponseDb(b, hf), 0) : 0;
  const dragBand = dragging !== null ? bands[dragging] : null;

  return (
    <div className="eq-graph-wrap" ref={wrap}>
      <svg ref={svg} className="eq-graph" data-shot="eq-graph" width={W} height={H} viewBox={`0 0 ${W} ${H}`}
        role="group" aria-label={t('eq.graphLabel')}
        onPointerMove={(e) => setHover(toLocal(e))}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={(e) => {
          if ((e.target as Element).closest('.marker')) return;
          const i = bands.findIndex((b) => !b.enabled);
          if (i < 0) return;
          const { px, py } = toLocal(e);
          onEdit(i, { enabled: true, type: 'peaking', frequency: fx(px), gain: gy(py) });
          onSelect(i);
        }}>
        <defs>
          <linearGradient id="eqFillUp" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.13" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0.03" />
          </linearGradient>
          <clipPath id="eqPlot"><rect x={PAD_L} y={PAD_T} width={plotW} height={plotH} /></clipPath>
        </defs>
        <rect x={PAD_L} y={PAD_T} width={plotW} height={plotH} className="plot-bg" />
        {MINOR_F.map((f) => <line key={f} x1={x(f)} x2={x(f)} y1={PAD_T} y2={H - PAD_B} className={MAJOR_F.has(f) ? 'grid major' : 'grid'} />)}
        {gridG.map((g) => <line key={g} x1={PAD_L} x2={W - PAD_R} y1={y(g)} y2={y(g)} className={g === 0 ? 'grid zero' : g % 6 === 0 ? 'grid major' : 'grid'} />)}
        {LABEL_F.map((f) => <text key={f} x={x(f)} y={H - 9} className="axis" textAnchor="middle">{fmtHz(f)}</text>)}
        {gridG.filter((g) => g % 6 === 0).map((g) => (
          <text key={g} x={W - PAD_R + 8} y={y(g) + 3.5} className={`axis ${g === 0 ? 'zero' : ''}`} textAnchor="start">{g > 0 ? `+${g}` : g === 0 ? '0' : `−${-g}`}</text>
        ))}
        <text x={W - PAD_R + 8} y={PAD_T - 1} className="axis unit" textAnchor="start">dB</text>
        <text x={W - PAD_R + 8} y={H - 9} className="axis unit" textAnchor="start">Hz</text>

        <g clipPath="url(#eqPlot)">
          {bands.map((b, i) => (i !== selected && active(b) ? <path key={i} d={toSpan(perBand[i])} className="curve-ghost" /> : null))}
          {sel && active(sel) && (
            <>
              <path d={`${toPath(perBand[selected])}${closeTo0}`} className="curve-band-fill" />
              <path d={toSpan(perBand[selected])} className="curve-band" />
            </>
          )}
          <path d={`${path}${closeTo0}`} className="curve-fill" fill="url(#eqFillUp)" />
          <path d={path} className="curve" />
          {inPlot && dragging === null && (
            <g className="hover" aria-hidden="true">
              <line x1={hover!.px} x2={hover!.px} y1={PAD_T} y2={H - PAD_B} className="hover-line" />
              <circle cx={hover!.px} cy={y(hdb)} r={3} className="hover-dot" />
            </g>
          )}
        </g>

        {bands.map((b, i) => {
          if (!b.enabled) return null;
          const hx = x(b.frequency);
          const hy = y(gainUsed(b.type) ? b.gain : 0);
          return (
            <g key={i} className={`marker ${i === selected ? 'sel' : ''}`}
              tabIndex={0} role="button"
              aria-label={t('eq.bandAria', { n: i + 1, type: typeLabel(b.type), freq: fmtHz(b.frequency, true), gain: gainUsed(b.type) ? `, ${fmtDb(b.gain)} dB` : '', q: b.q })}
              onFocus={() => onSelect(i)}
              onKeyDown={onMarkerKey(i, b)}
              onContextMenu={(e) => { e.preventDefault(); onEdit(i, { enabled: false }); }}
              onPointerDown={(e) => { if (e.button !== 0) return; (e.currentTarget as Element).setPointerCapture(e.pointerId); onSelect(i); setDragging(i); }}
              onPointerUp={() => setDragging(null)}
              onLostPointerCapture={() => setDragging(null)}
              onPointerMove={(e) => {
                if (!(e.currentTarget as Element).hasPointerCapture(e.pointerId)) return;
                const { px, py } = toLocal(e);
                const patch: Partial<EqBand> = { frequency: clamp(fx(px), caps.minFreq, caps.maxFreq) };
                if (gainUsed(b.type)) patch.gain = gy(py);
                onEdit(i, patch);
              }}>
              <circle cx={hx} cy={hy} r={15} className="marker-hit" />
              {i === selected && <circle cx={hx} cy={hy} r={13} className="marker-ring" />}
              <circle cx={hx} cy={hy} r={8.5} className="marker-dot" />
              <text x={hx} y={hy + 3.3} textAnchor="middle" className={`marker-num ${i >= 9 ? 'two' : ''}`}>{i + 1}</text>
            </g>
          );
        })}

        {inPlot && dragging === null && (() => {
          const label = `${fmtHz(hf, true)}   ${fmtDb(hdb)} dB`;
          const wTxt = label.length * 6.4 + 16;
          const left = hover!.px + 10 + wTxt > W - PAD_R ? hover!.px - 10 - wTxt : hover!.px + 10;
          return (
            <g className="readout" aria-hidden="true" transform={`translate(${left.toFixed(1)},${PAD_T + 8})`}>
              <rect width={wTxt} height={20} rx={4} />
              <text x={8} y={13.5}>{label}</text>
            </g>
          );
        })()}
        {dragBand && (() => {
          const label = `${fmtHz(dragBand.frequency, true)}${gainUsed(dragBand.type) ? `   ${fmtDb(dragBand.gain)} dB` : ''}   Q ${+dragBand.q.toFixed(2)}`;
          const wTxt = label.length * 6.4 + 16;
          const hx = x(dragBand.frequency), hy = y(gainUsed(dragBand.type) ? dragBand.gain : 0);
          const left = clamp(hx - wTxt / 2, PAD_L + 2, W - PAD_R - wTxt - 2);
          const top = hy - 44 < PAD_T ? hy + 22 : hy - 42;
          return (
            <g className="readout" aria-hidden="true" transform={`translate(${left.toFixed(1)},${top.toFixed(1)})`}>
              <rect width={wTxt} height={20} rx={4} />
              <text x={8} y={13.5}>{label}</text>
            </g>
          );
        })()}
      </svg>
    </div>
  );
}

/* ------------------------------ bands ------------------------------ */

function BandStrip({ bands, selected, onSelect }: { bands: EqBand[]; selected: number; onSelect: (i: number) => void }) {
  return (
    <div className="band-strip" role="toolbar" aria-label={t('eq.bands')} style={{ ['--n' as string]: bands.length }}>
      {bands.map((b, i) => (
        <button key={i} type="button" className={`band-chip ${i === selected ? 'sel' : ''} ${b.enabled ? '' : 'off'}`}
          aria-pressed={i === selected} onClick={() => onSelect(i)}
          aria-label={b.enabled ? t('eq.bandN', { n: i + 1 }) : t('eq.bandNOff', { n: i + 1 })}>
          <span className="band-num num">{String(i + 1).padStart(2, '0')}</span>
          <span className="band-freq num">{b.enabled ? fmtHz(b.frequency) : t('eq.off')}</span>
          <span className="band-gain num">{b.enabled && gainUsed(b.type) ? fmtDb(b.gain) : b.enabled ? typeAbbr(b.type) : '—'}</span>
        </button>
      ))}
    </div>
  );
}

function BandInspector({ index, band, caps, onEdit, onReset, onFlatten }: {
  index: number; band: EqBand; caps: EqCapabilities; onEdit: (p: Partial<EqBand>) => void; onReset: () => void; onFlatten: () => void;
}) {
  const usesGain = gainUsed(band.type);
  const off = !band.enabled;
  const ids = { f: useId(), g: useId(), q: useId() };
  return (
    <div className={`inspector ${off ? 'is-off' : ''}`}>
      <div className="insp-col insp-id">
        <span className="insp-caption">{t('eq.band')}</span>
        <div className="insp-id-row">
          <span className="insp-num num">{String(index + 1).padStart(2, '0')}</span>
          <span className="insp-enable">
            <Switch label={t('eq.bandEnabled', { n: index + 1 })} checked={band.enabled} onChange={(v) => onEdit({ enabled: v })} />
            <span className="insp-state">{band.enabled ? t('eq.on') : t('eq.off')}</span>
          </span>
        </div>
      </div>
      <div className="insp-col insp-type">
        <Select label={t('eq.filter')} value={band.type} disabled={off}
          options={caps.filterTypes.map((ft) => ({ value: ft, label: typeLabel(ft) }))} onChange={(ft) => onEdit({ type: ft })} />
      </div>
      <div className="insp-col insp-knobs">
        <KnobField id={ids.f} label={t('eq.freq')} unit="Hz" value={band.frequency} min={caps.minFreq} max={caps.maxFreq} decimals={0} disabled={off}
          log step={1} valueText={fmtHz(band.frequency, true)} onCommit={(v) => onEdit({ frequency: v })} />
        <KnobField id={ids.g} label={t('eq.gain')} unit="dB" value={band.gain} min={caps.minGain} max={caps.maxGain} decimals={1} disabled={off || !usesGain}
          bipolar step={caps.gainStep} valueText={`${fmtDb(band.gain)} dB`}
          hint={!usesGain ? t('eq.ignoresGain', { type: typeLabel(band.type) }) : undefined} onCommit={(v) => onEdit({ gain: v })} />
        <KnobField id={ids.q} label="Q" value={band.q} min={caps.minQ} max={caps.maxQ} decimals={3} disabled={off}
          log step={0.01} valueText={`Q ${band.q}`} onCommit={(v) => onEdit({ q: v })} />
      </div>
      <div className="insp-col insp-actions">
        <button type="button" className="btn ghost small" onClick={onReset}><Icon name="reset" size={14} /> {t('eq.resetBand')}</button>
        <button type="button" className="btn ghost small" onClick={onFlatten}><Icon name="sliders" size={14} /> {t('eq.flatten')}</button>
      </div>
    </div>
  );
}

/** A knob with its label above and an editable number below. */
function KnobField({ id, label, unit, value, min, max, decimals, disabled, hint, log, bipolar, step, valueText, onCommit }: {
  id: string; label: string; unit?: string; value: number; min: number; max: number; decimals: number; disabled?: boolean; hint?: string;
  log?: boolean; bipolar?: boolean; step: number; valueText: string; onCommit: (v: number) => void;
}) {
  const labelId = `${id}-label`;
  return (
    <div className={`knob-field ${disabled ? 'is-disabled' : ''}`}>
      <span className="ctl-label" id={labelId}>{label}</span>
      <Knob label={label} labelledBy={labelId} value={value} min={min} max={max} log={log} bipolar={bipolar} step={step} disabled={disabled}
        valueText={valueText} onChange={(v) => onCommit(clamp(v, min, max))} />
      <NumberField id={id} label={label} unit={unit} value={value} min={min} max={max} decimals={decimals} disabled={disabled} hint={hint} onCommit={onCommit} />
    </div>
  );
}

function NumberField({ id, label, unit, value, min, max, decimals, disabled, hint, onCommit }: {
  id: string; label: string; unit?: string; value: number; min: number; max: number; decimals: number; disabled?: boolean; hint?: string; onCommit: (v: number) => void;
}) {
  const fmt = (v: number) => String(+v.toFixed(decimals));
  const [s, setS] = useState(fmt(value));
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);
  useEffect(() => { if (!editing) setS(fmt(value)); }, [value, editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = () => {
    setEditing(false);
    if (cancelled.current) { cancelled.current = false; setS(fmt(value)); return; }
    const t = s.trim().replace(',', '.');
    const n = /k$/i.test(t) ? Number(t.slice(0, -1)) * 1000 : Number(t);
    if (Number.isFinite(n) && t !== '') { const c = clamp(n, min, max); setS(fmt(c)); if (c !== value) onCommit(c); }
    else setS(fmt(value));
  };
  return (
    <div className="num-field">
      <div className="num-wrap">
        <input id={id} className="num-input num" inputMode="decimal" value={s} disabled={disabled} aria-label={`${label}${unit ? ` (${unit})` : ''}`}
          aria-describedby={`${id}-h`}
          onFocus={() => setEditing(true)} onChange={(e) => setS(e.target.value)} onBlur={done}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); done(); }
            if (e.key === 'Escape') { e.preventDefault(); cancelled.current = true; (e.target as HTMLInputElement).blur(); }
          }} />
        {unit && <span className="num-unit">{unit}</span>}
      </div>
      <span id={`${id}-h`} className="field-hint">{hint ?? `${fmt(min)}–${fmt(max)}`}</span>
    </div>
  );
}
