// Headset page. Edits go into a local draft (the active profile + global
// settings). With Live preview on, each change is also sent with devices:set
// (one request in flight, latest value per key wins). Save writes the draft with
// profiles:save; Revert re-deploys the saved profile with profiles:apply.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings, DeviceSummary, EqState, ProfileStoreData, SettingDescriptor, SettingValue } from '../../../shared/types';
import { api, hex4 } from '../api';
import { DiagnosticsPanel } from '../components/DiagnosticsPanel';
import { useDialogs } from '../components/Dialogs';
import { EqEditor, presetBands } from '../components/EqEditor';
import { Icon, type IconName } from '../components/icons';
import { Badges, Row, SettingControl } from '../components/SettingControl';
import { Callout, IconButton, Section, Select, Slider, Switch } from '../components/ui';
import { connectionLabel, deviceDisplayName, isHeldBack, micState } from '../lib/device-state';
import { loadPref, sameValue, savePref } from '../lib/format';
import { setNavGuard } from '../lib/nav-guard';
import { DeviceModel } from '../components/art/DeviceModel';
import { keysForSize } from '../components/art/keyboard-sizes';
import { detectKeyboardSize } from '../../../shared/keyboard-size';
import { isColorZones, isDeviceCategory, liveDpi, orderGroups } from '../../../shared/categories';
import { t, tMaybe, type MsgKey } from '../i18n';

const GROUP_TITLE: Record<string, string> = { Audio: 'Output', Equalizer: 'Spatial' };

interface Props {
  device: DeviceSummary;
  settings: AppSettings;
  profiles: ProfileStoreData;
  onOpenSettings: () => void;
  onOpenProfiles: () => void;
}

/** Keyboard layout from the pack size or the product name; undefined keeps the model's own board (imageKey). */
function boardKeysFor(device: DeviceSummary, category: string) {
  if (category !== 'keyboard') return undefined;
  const r = detectKeyboardSize({ declared: device.model3d?.size, name: device.name });
  return r.source === 'default' ? undefined : keysForSize(r.size);
}

const secId = (group: string) => `sec-${group.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

const isStored = (d: SettingDescriptor) => d.kind !== 'action' && d.kind !== 'readonly' && d.scope !== 'device';

export function DevicePage({ device, settings, profiles, onOpenSettings, onOpenProfiles }: Props) {
  const dialogs = useDialogs();
  const model = device.model;
  const descriptors = useMemo(() => [...device.descriptors].sort((a, b) => (a.order ?? 50) - (b.order ?? 50)), [device.descriptors]);
  const byKey = useMemo(() => new Map(descriptors.map((d) => [d.key, d])), [descriptors]);
  const modelProfiles = profiles.profiles.filter((p) => p.model === model);
  const profile = modelProfiles.find((p) => p.id === device.activeProfileId)
    ?? modelProfiles.find((p) => p.id === profiles.defaults[model]) ?? modelProfiles[0] ?? null;
  const globals = profiles.globals[model];
  const userPresets = profiles.userPresets[model] ?? [];

  // Saved values: the profile (or global store) first, then what the device reports, then the default.
  const saved = useMemo(() => {
    const o: Record<string, SettingValue> = {};
    for (const d of descriptors) {
      if (!isStored(d)) continue;
      const src = d.scope === 'global' ? globals : profile?.settings;
      o[d.key] = src?.[d.key] ?? device.settings[d.key] ?? d.default;
    }
    return o;
  }, [descriptors, globals, profile, device.settings]);
  const savedKey = JSON.stringify(saved);

  const [draft, setDraft] = useState(saved);
  const touched = useRef(new Set<string>());
  const lastProfileId = useRef(profile?.id);
  useEffect(() => {
    if (lastProfileId.current !== profile?.id) { touched.current.clear(); lastProfileId.current = profile?.id; }
    setDraft((cur) => {
      const next = { ...saved };
      for (const k of touched.current) if (k in cur) next[k] = cur[k];
      return next;
    });
  }, [savedKey, profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirtyKeys = Object.keys(saved).filter((k) => !sameValue(draft[k], saved[k]));
  const dirty = dirtyKeys.length > 0;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => { setNavGuard(() => dirtyRef.current); return () => setNavGuard(null); }, []);

  /* ---- live preview queue ---- */
  const [live, setLive] = useState<boolean>(() => loadPref('livePreview', true));
  const queue = useRef(new Map<string, SettingValue>());
  const inflight = useRef(false);
  const previewed = useRef(false);
  const pump = async (): Promise<void> => {
    if (inflight.current) return;
    const next = queue.current.entries().next();
    if (next.done) return;
    const [k, v] = next.value;
    queue.current.delete(k);
    inflight.current = true;
    try {
      const r = await api.invoke('devices:set', device.id, k, v);
      if (!r.ok) dialogs.toast('err', `${byKey.get(k)?.label ?? k}: ${r.error ?? t('dp.failed')}`);
    } catch (e) {
      dialogs.toast('err', (e as Error).message);
    } finally {
      inflight.current = false;
      void pump();
    }
  };
  const preview = (k: string, v: SettingValue) => {
    if (byKey.get(k)?.noLiveDeploy) return;
    queue.current.delete(k);
    queue.current.set(k, v);
    previewed.current = true;
    void pump();
  };

  /** Painting keys or picking a colour while the effect cannot show it switches the effect first (Per key / Static). */
  const autoEffect = (d: SettingDescriptor) => {
    const eff = byKey.get('lighting.effect');
    if (!eff || eff.kind !== 'select' || d.key === eff.key) return;
    const cur = String(valueOf(eff));
    const has = (v: string) => eff.options?.some((o) => String(o.value) === v);
    const want = d.key === 'lighting.keys' && has('perKey') && cur !== 'perKey' ? 'perKey'
      : ['lighting.color', 'lighting.color1', 'lighting.color2', 'lighting.brightness'].includes(d.key) && cur === 'off' && has('static') ? 'static'
      : null;
    if (want) change(eff, want);
  };

  const change = (d: SettingDescriptor, v: SettingValue) => {
    autoEffect(d);
    if (d.scope === 'device') {
      // Live OS / device state: applied at once, never part of a profile.
      void api.invoke('devices:set', device.id, d.key, v).then((r) => { if (!r.ok) dialogs.toast('err', r.error ?? t('dp.failed')); });
      return;
    }
    touched.current.add(d.key);
    setDraft((cur) => ({ ...cur, [d.key]: v }));
    if (live) preview(d.key, v);
  };

  const redeploySaved = async () => {
    queue.current.clear();
    if (!previewed.current) return;
    previewed.current = false;
    const r = await api.invoke('profiles:apply', device.id);
    if (!r.ok) dialogs.toast('err', r.error ?? t('dp.restoreFailed'));
  };

  const toggleLive = (on: boolean) => {
    setLive(on);
    savePref('livePreview', on);
    if (!on) void redeploySaved();
    else for (const k of dirtyKeys) preview(k, draft[k]);
  };

  const revert = async () => {
    touched.current.clear();
    setDraft(saved);
    await redeploySaved();
  };

  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!profile || !dirty || saving) return;
    for (const k of dirtyKeys) {
      const d = byKey.get(k);
      if (!d?.confirmOnSave) continue;
      const ok = await dialogs.confirm({ title: d.label, body: d.confirmOnSave, confirmLabel: t('dlg.saveRestart'), danger: true });
      if (!ok) {
        touched.current.delete(k);
        setDraft((cur) => ({ ...cur, [k]: saved[k] }));
        dialogs.toast('warn', t('dp.saveCancelled', { label: d.label }));
        return;
      }
    }
    setSaving(true);
    try {
      // Edited custom presets are written to the preset itself on Save.
      for (const k of dirtyKeys) {
        const d = byKey.get(k);
        if (d?.kind !== 'eq' || !d.eq) continue;
        const st = draft[k] as EqState;
        const up = userPresets.find((p) => p.id === st.presetId);
        if (up && !sameValue(presetBands(up, d.eq), st.bands)) await api.invoke('eq:savePreset', model, { ...up, bands: st.bands, preamp: st.preamp });
      }
      const profileValues: Record<string, SettingValue> = { ...profile.settings };
      const globalValues: Record<string, SettingValue> = {};
      for (const d of descriptors) {
        if (!isStored(d) || !(d.key in draft)) continue;
        if (d.scope === 'global') globalValues[d.key] = draft[d.key];
        else profileValues[d.key] = draft[d.key];
      }
      const r = await api.invoke('profiles:save', device.id, profile.id, profileValues, globalValues);
      touched.current.clear();
      previewed.current = false;
      if (!r.ok) dialogs.toast('err', t('dp.savedDeviceError', { error: r.error ?? '?' }));
      else if (r.deferred || r.note) dialogs.toast('warn', t('dp.savedNotSent', { name: profile.name, note: r.note ?? t('dev.heldShort') }));
      else dialogs.toast('ok', t(r.written?.length ? 'dp.savedSent' : 'dp.saved', { name: profile.name }));
    } catch (e) {
      dialogs.toast('err', (e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;
  // Leaving the device page ends the live preview session: drop the queue and put the saved
  // profile back on the hardware so a half-edited value never sticks.
  useEffect(() => () => {
    queue.current.clear();
    if (previewed.current) {
      previewed.current = false;
      void api.invoke('profiles:apply', device.id).catch(() => undefined);
    }
  }, [device.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void saveRef.current(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const switchProfile = async (id: string) => {
    if (id === profile?.id) return;
    if (dirty && !(await dialogs.confirm({ title: t('dlg.discardTitle'), body: t('dp.switchDiscardBody'), confirmLabel: t('dlg.discard'), danger: true }))) return;
    queue.current.clear();
    previewed.current = false;
    touched.current.clear();
    await api.invoke('profiles:activate', model, id);
  };

  /* ---- section navigation (all settings are shown inline; the nav jumps between them) ---- */
  const scroller = useRef<HTMLDivElement>(null);
  const [activeSec, setActiveSec] = useState<string | null>(null);
  const jump = (id: string) => {
    setActiveSec(id);
    document.getElementById(secId(id))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const eqSlots = descriptors.filter((d) => d.kind === 'eq' && !d.hidden && d.eq);
  const audioMode = byKey.get('audioMode');
  const reportedMode = device.status.extra.audioMode;
  const slotForMode = (m: unknown) => eqSlots[Number(m)]?.key;
  const [slot, setSlot] = useState<string>(() => slotForMode(reportedMode ?? (audioMode ? draft.audioMode : 0)) ?? eqSlots[0]?.key ?? '');
  useEffect(() => { const k = slotForMode(reportedMode); if (k) setSlot(k); }, [reportedMode]); // eslint-disable-line react-hooks/exhaustive-deps
  const changeSlot = (k: string) => {
    setSlot(k);
    // The hidden audioMode setting follows the EQ channel tab (0 = 2.4 GHz, 1 = Bluetooth).
    const i = eqSlots.findIndex((s) => s.key === k);
    if (audioMode && i >= 0 && draft.audioMode !== i) change(audioMode, i);
  };

  /* ---- groups ---- */
  const groups = new Map<string, SettingDescriptor[]>();
  for (const d of descriptors) {
    if (d.hidden || d.kind === 'eq') continue;
    groups.set(d.group, [...(groups.get(d.group) ?? []), d]);
  }
  const category = isDeviceCategory(device.category) ? device.category : 'headset';
  // Tiles: the EQ editor is its own tile; the Equalizer group (spatial etc.) joins it.
  const tileIds = orderGroups(category, [...(eqSlots.length ? ['Equalizer'] : []), ...groups.keys()]);
  const tileKey = tileIds.join('|');
  // Highlight the nav entry of the section in view.
  useEffect(() => {
    const root = scroller.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver((entries) => {
      const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (top) setActiveSec(top.target.getAttribute('data-group'));
    }, { root, rootMargin: '-15% 0px -65% 0px' });
    root.querySelectorAll('.dp-sec').forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [tileKey]);

  const held = (d: SettingDescriptor) => isHeldBack(d, device, settings);
  // DPI stages: the active stage follows the mouse (DPI button), the stage list stays the draft's.
  const valueOf = (d: SettingDescriptor) => (d.scope === 'device' ? device.settings[d.key]
    : d.kind === 'dpiStages' ? liveDpi(draft[d.key], device.settings[d.key]) : draft[d.key]) ?? d.default;
  const gated = device.experimental && !device.mock && !settings.experimental;
  const s = device.status;

  const renderGroup = (g: string) => {
    const list = groups.get(g)!;
    if (g === 'Microphone') return <MicCard key={g} device={device} list={list} valueOf={valueOf} change={change} held={held} />;
    if (g === 'Factory reset') return <ActionsCard key={g} title={t('dp.factoryReset')} device={device} list={list} held={held} />;
    const title = groupLabel(g);
    const settingsList = list.filter((d) => d.kind !== 'action');
    const actions = list.filter((d) => d.kind === 'action');
    // When every control in a group is experimental, say so once next to the group title.
    const allExp = groupExperimental(list);
    return (
      <Section key={g} title={title}>
        {settingsList.map((d) => (
          <div key={d.key} className="row-wrap">
            <SettingControl d={d} value={valueOf(d)} heldBack={held(d)} hideExp={allExp} onChange={(v) => change(d, v)} />
            {d.confirmOnSave && (
              <Callout tone={dirtyKeys.includes(d.key) ? 'warn' : 'info'} icon={dirtyKeys.includes(d.key) ? 'warn' : 'refresh'}>
                {dirtyKeys.includes(d.key) ? t('dp.restartNow') : t('dp.restartOnSave')}
                {d.noLiveDeploy && ` ${t('dp.noLivePreview')}`}
              </Callout>
            )}
          </div>
        ))}
        {actions.length > 0 && <ActionList device={device} list={actions} held={held} hideExp={allExp} />}
      </Section>
    );
  };

  const connState = s.connected ? 'on' : s.connection === 'offline' ? 'alert' : 'off';
  const connIcon: IconName = !s.connected ? (s.connection === 'offline' ? 'unlink' : 'info')
    : s.connection === 'usb' ? 'usb' : s.connection === 'bluetooth' ? 'bluetooth' : 'signal';

  /* ---- hero lighting colour: follows the device's lighting setting when it has one ---- */
  const lightKey = ['lighting.color', 'lighting.color1', 'chromaColor1', 'color'].find((k) => typeof draft[k] === 'string' && /^#[0-9a-f]{6}$/i.test(String(draft[k])));
  const lightOff = ['lighting.effect', 'chromaEffect'].some((k) => draft[k] === 'off' || draft[k] === 0);
  const lightEffect = ['lighting.effect', 'chromaEffect'].map((k) => draft[k]).find((v) => typeof v === 'string') as string | undefined;
  const glow = lightKey && !lightOff ? String(draft[lightKey]) : 'var(--text-3)';
  const zoneColors = (() => { const z = draft['lighting.zones']; return isColorZones(z) ? z.zones : undefined; })();


  const groupLabel = (g: string) => tMaybe(`group.${g}`) ?? GROUP_TITLE[g] ?? g;

  const battery = s.battery;
  const chargeState = s.extra.chargeState as string | undefined;

  return (
    <div className="device-page" data-category={category} style={{ ['--glow' as string]: glow }}>
      <div className="page-scroll" data-shot="scroll" ref={scroller}>
        <div className="page-inner dp">
          <header className="dp-hero">
            <div className="dp-art">
              <div className="hero-halo" aria-hidden="true" />
              <DeviceModel kind={device.imageKey} shape={device.model3d} deviceId={device.id} category={category}
                keys={boardKeysFor(device, category)}
                glow={glow} zoneColors={zoneColors} effect={lightEffect} dim={!s.connected || lightOff} />
            </div>
            <div className="dp-hero-main">
              <div className="dp-id">
                <div className="dp-meta">
                  <span className="dp-cat">{t(`cat1.${category}` as MsgKey)}</span>
                  {device.mock && <span>{t('dev.simulated')}</span>}
                  {device.experimental && !settings.experimental && <span title={device.protocolSource}>{t('dev.expProtocol')}</span>}
                </div>
                <h1 className="dp-name">{deviceDisplayName(device)}</h1>
                <div className="hero-ids">
                  <span className="num">{hex4(device.vendorId).slice(2).toUpperCase()}:{hex4(device.productId).slice(2).toUpperCase()}</span>
                  <IconButton icon="refresh" size={14} className="tiny" label={t('dev.refresh')} onClick={() => void api.invoke('devices:refresh', device.id)} />
                </div>
              </div>
              <div className="dp-hero-grid">
                <div className="dp-stats">
                  {(battery !== null || !s.connected) && <BatteryRing level={s.connected ? battery : null} charging={!!s.charging} chargeState={chargeState} />}
                  <div className="hero-stat">
                    <span className="hero-stat-k">{t('dev.connection')}</span>
                    <span className={`hero-stat-v conn conn-${connState}`}><Icon name={connIcon} size={16} /> {connectionLabel(device)}</span>
                  </div>
                </div>
                <div className="hero-profile">
                  <span className="hero-stat-k" id="profile-label">{t('dev.profile')}</span>
                  <div className="hero-profile-ctl">
                    {profile
                      ? <Select label={t('dev.profile')} hideLabel value={profile.id} options={modelProfiles.map((p) => ({ value: p.id, label: p.name }))} onChange={(id) => void switchProfile(id)} />
                      : <span className="muted">{t('bar.noProfile')}</span>}
                    <IconButton icon="layers" label={t('dev.manageProfiles')} onClick={onOpenProfiles} />
                  </div>
                </div>
              </div>
            </div>
          </header>

          <div className="dp-main">
            {(!s.connected || gated) && (
              <div className={`notice ${!s.connected ? 'is-offline' : ''}`} role="status">
                <Icon name={!s.connected ? 'unlink' : 'flask'} size={18} className="notice-icon" />
                <p>
                  {!s.connected
                    ? <><b>{t('dev.offlineTitle', { name: deviceDisplayName(device) })}</b> {t('dev.offlineBody')}</>
                    : <><b>{t('dev.heldTitle')}</b> {t('dev.heldBody')}</>}
                </p>
                {gated && <button type="button" className="btn small" onClick={onOpenSettings}>{t('dev.openSettings')}</button>}
              </div>
            )}
            {device.lastError && <Callout tone="danger">{device.lastError}</Callout>}

            {tileIds.length > 1 && (
              <nav className="dp-nav" aria-label={t('dp.sections')}>
                {tileIds.map((id) => {
                  return (
                    <button key={id} type="button" className={`dp-nav-item ${activeSec === id ? 'on' : ''}`} data-tile={TILE_ID[id] ?? id.toLowerCase()}
                      aria-current={activeSec === id ? 'true' : undefined} onClick={() => jump(id)}>
                      <Icon name={TILE_ICON[id] ?? 'sliders'} size={15} />
                      <span>{groupLabel(id)}</span>
                    </button>
                  );
                })}
              </nav>
            )}

            {tileIds.map((id) => (
              <section key={id} id={secId(id)} className={`dp-sec ${id === 'Equalizer' ? 'dp-sec-eq' : ''}`} data-group={id} data-sec={TILE_ID[id] ?? id.toLowerCase()}>
                <header className="dp-sec-head">
                  <span className="dp-sec-icon"><Icon name={TILE_ICON[id] ?? 'sliders'} size={18} /></span>
                  <h2>{groupLabel(id)}</h2>
                </header>
                <div className="dp-sec-body" data-shot={id === 'Lighting' ? 'panel-scroll' : undefined}>
                  {id === 'Equalizer' && eqSlots.length > 0 && (
                    <EqEditor model={model} slots={eqSlots} activeSlot={slot} onSlotChange={changeSlot} values={draft}
                      userPresets={userPresets} heldBack={held} onChange={(k, v) => change(byKey.get(k)!, v)} />
                  )}
                  {groups.has(id) && renderGroup(id)}
                </div>
              </section>
            ))}
            {tileIds.length === 0 && <p className="muted">{t('dev.noControls')}</p>}

            <DiagnosticsPanel device={device} />
          </div>
        </div>
      </div>

      <footer className="action-bar">
        <div className="live">
          {s.connected
            ? <><Switch id="live-preview" label={t('bar.live')} checked={live} onChange={toggleLive} /><label htmlFor="live-preview">{t('bar.live')} <span className="muted">{live ? t('bar.on') : t('bar.off')}</span></label></>
            : <span className="offline-note"><Icon name="unlink" size={14} /> {t('bar.offline')}</span>}
        </div>
        <div className={`save-state ${dirty ? 'dirty' : ''}`} aria-live="polite">
          <span className="save-dot" aria-hidden="true" />
          {!profile ? t('bar.noProfile') : dirty ? <>{t('bar.unsaved', { n: dirtyKeys.length })} <b>{profile.name}</b></> : <><b>{profile.name}</b> {t('bar.saved')}</>}
        </div>
        <button type="button" className="btn ghost" data-action="revert" disabled={!dirty || saving} onClick={() => void revert()}><Icon name="reset" size={15} />{t('bar.revert')}</button>
        <button type="button" className="btn primary" data-action="save" disabled={!dirty || saving || !profile} onClick={() => void save()} title="Ctrl+S">
          <Icon name="check" size={15} />{saving ? t('bar.saving') : t('bar.save')}<kbd>Ctrl S</kbd>
        </button>
      </footer>
    </div>
  );
}

const TILE_ICON: Record<string, IconName> = {
  Equalizer: 'eq', Audio: 'speaker', Microphone: 'mic', Power: 'power', Haptics: 'haptics', Lighting: 'bulb', Wireless: 'signal',
  Performance: 'gauge', Buttons: 'cursor', Keys: 'keyboard', Input: 'mic', Filters: 'filter', Device: 'info', Advanced: 'sliders', 'Factory reset': 'reset'
};
const TILE_ID: Record<string, string> = {
  Equalizer: 'eq', Audio: 'output', Microphone: 'mic', Power: 'power', Haptics: 'haptics', Lighting: 'lighting', Wireless: 'wireless',
  Performance: 'perf', Buttons: 'buttons', Keys: 'keys', Input: 'mic', Filters: 'filters', Device: 'device', Advanced: 'advanced', 'Factory reset': 'reset'
};

/** Battery as a ring with the percentage in the middle; pulses while charging. */
function BatteryRing({ level, charging, chargeState }: { level: number | null; charging: boolean; chargeState?: string }) {
  const r = 30, c = 2 * Math.PI * r;
  const pct = level === null ? 0 : Math.max(0, Math.min(100, level));
  const tone = level === null ? 'none' : charging ? 'charge' : pct <= 15 ? 'low' : pct <= 35 ? 'mid' : 'ok';
  const state = level === null ? t('dev.unknown') : chargeState === 'charged' ? t('dev.charged') : charging ? t('dev.charging') : t('dev.remaining');
  return (
    <div className={`bat-ring tone-${tone}`} role="img" aria-label={`${t('dev.battery')} ${level === null ? t('dev.unknown') : `${pct} %`}`}>
      <svg viewBox="0 0 72 72" width="72" height="72" aria-hidden="true">
        <circle cx="36" cy="36" r={r} className="bat-track" />
        <circle cx="36" cy="36" r={r} className="bat-fill" strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 36 36)" />
      </svg>
      <div className="bat-text">
        <span className="bat-pct num">{level === null ? '—' : pct}<small>{level === null ? '' : '%'}</small></span>
      </div>
      <div className="bat-meta">
        <span className="hero-stat-k">{t('dev.battery')}</span>
        <span className="hero-stat-v">{charging && <Icon name="bolt" size={14} />} {state}</span>
      </div>
    </div>
  );
}

/* ------------------------------ group markers ------------------------------ */

const groupExperimental = (list: SettingDescriptor[]) => list.length > 0 && list.every((d) => d.experimental && !d.stubbed);


/* ------------------------------ microphone ------------------------------ */

function MicCard({ device, list, valueOf, change, held }: {
  device: DeviceSummary; list: SettingDescriptor[]; valueOf: (d: SettingDescriptor) => SettingValue;
  change: (d: SettingDescriptor, v: SettingValue) => void; held: (d: SettingDescriptor) => boolean;
}) {
  const mic = micState(device);
  const allExp = groupExperimental(list);
  const chip = mic === 'removed' ? <span className="mic-state warn"><Icon name="micGone" size={14} /> {t('dp.micRemoved')}</span>
    : mic === 'muted' ? <span className="mic-state danger"><Icon name="micOff" size={14} /> {t('dp.micMuted')}</span>
    : mic === 'live' ? <span className="mic-state ok"><span className="led on" aria-hidden="true" /> {t('dp.micLive')}</span>
    : null;
  return (
    <Section title={tMaybe('group.Microphone') ?? 'Microphone'} aside={chip ?? undefined}>
      {list.map((d) => d.kind === 'slider' ? (
        <div key={d.key} className="row row-fader">
          <Slider label={d.label} adornment={<Badges d={d} heldBack={held(d)} hideExp={allExp} />} value={Number(valueOf(d))} min={d.min ?? 0} max={d.max ?? 100} step={d.step ?? 1} unit={d.unit}
            lowLabel={t('dp.low')} highLabel={t('dp.high')} onCommit={(v) => change(d, v)} />
          {d.description && <p className="row-desc">{d.description}</p>}
        </div>
      ) : <SettingControl key={d.key} d={d} value={valueOf(d)} heldBack={held(d)} hideExp={allExp} onChange={(v) => change(d, v)} />)}
      <MicPreview deviceName={deviceDisplayName(device)} disabled={mic === 'removed'} />
    </Section>
  );
}

function MicPreview({ deviceName, disabled }: { deviceName: string; disabled: boolean }) {
  const [on, setOn] = useState(false);
  const [label, setLabel] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const stream = useRef<MediaStream | null>(null);

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (audio.current) audio.current.srcObject = null;
    setOn(false);
  };
  useEffect(() => stop, []);
  useEffect(() => { if (disabled) stop(); }, [disabled]);

  const start = async () => {
    setErr(null);
    try {
      let st = await navigator.mediaDevices.getUserMedia({ audio: true });
      const words = deviceName.toLowerCase().split(/\s+/).slice(0, 2).join(' ');
      const inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput');
      const match = inputs.find((d) => d.label.toLowerCase().includes(deviceName.toLowerCase())) ?? inputs.find((d) => words && d.label.toLowerCase().includes(words));
      if (match && st.getAudioTracks()[0]?.getSettings().deviceId !== match.deviceId) {
        st.getTracks().forEach((t) => t.stop());
        st = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: match.deviceId } } });
      }
      stream.current = st;
      setLabel(match?.label ?? st.getAudioTracks()[0]?.label ?? t('dp.defaultMic'));
      if (audio.current) { audio.current.srcObject = st; await audio.current.play().catch(() => undefined); }
      setOn(true);
    } catch (e) {
      setErr((e as Error).message || t('dp.micUnavailable'));
      stop();
    }
  };

  return (
    <div className={`mic-preview ${on ? 'on' : ''}`}>
      <div className="row-text">
        <div className="row-label"><span className="ctl-label">{t('dp.micPreview')}</span></div>
        <p className="row-desc">
          {disabled ? t('dp.micAttach')
            : err ? t('dp.micOpenFailed', { error: err })
            : on ? t('dp.micListening', { label: label ?? '' })
            : t('dp.micHint')}
        </p>
      </div>
      <button type="button" className={`btn ${on ? 'on-air' : ''}`} aria-pressed={on} disabled={disabled} onClick={() => (on ? stop() : void start())}
        aria-label={on ? t('dp.micStopAria') : t('dp.micStartAria')}>
        <Icon name={on ? 'wave' : 'mic'} size={15} /> {on ? t('dp.stop') : t('dp.listen')}
      </button>
      <audio ref={audio} autoPlay hidden />
    </div>
  );
}

/* ------------------------------ actions ------------------------------ */

function actionBlock(d: SettingDescriptor, device: DeviceSummary, held: boolean): string | null {
  if (d.stubbed) return t('dp.actUnknown');
  if (held) return t('dp.actHeld');
  if (!device.status.connected) return t('dp.actOffline');
  return null;
}

function ActionList({ device, list, held, hideExp }: { device: DeviceSummary; list: SettingDescriptor[]; held: (d: SettingDescriptor) => boolean; hideExp?: boolean }) {
  const dialogs = useDialogs();
  return (
    <>
      {list.map((d) => {
        const block = actionBlock(d, device, held(d));
        return (
          <Row key={d.key} label={d.label} tags={<Badges d={d} heldBack={held(d)} hideExp={hideExp} />} desc={block}>
            <button type="button" className="btn" disabled={!!block} onClick={async () => {
              if (!(await dialogs.confirm({ title: d.label, body: t('dp.runConfirm', { label: d.label }) }))) return;
              const r = await api.invoke('devices:action', device.id, d.key);
              dialogs.toast(r.ok ? 'ok' : 'err', r.ok ? `${t('dp.done', { label: d.label })}${r.note ? ` (${r.note})` : ''}` : r.error ?? t('dp.failed'));
            }}>{t('dp.run')}</button>
          </Row>
        );
      })}
    </>
  );
}

function ActionsCard({ title, device, list, held }: { title: string; device: DeviceSummary; list: SettingDescriptor[]; held: (d: SettingDescriptor) => boolean }) {
  const dialogs = useDialogs();
  return (
    <Section title={title}>
      {list.map((d) => {
        const block = actionBlock(d, device, held(d));
        return (
          <Row key={d.key} label={t('dp.restoreFactory')} tags={<Badges d={d} heldBack={held(d)} />}
            desc={<>
              {t('dp.restoreFactoryDesc')}
              {block && <span className="row-block"><Icon name="info" size={13} /> {block}</span>}
            </>}>
            <button type="button" className="btn danger-outline" disabled={!!block} onClick={async () => {
              const ok = await dialogs.confirm({
                title: t('dp.factoryReset'), danger: true, confirmLabel: t('dp.resetDevice'),
                body: t('dp.resetConfirm')
              });
              if (!ok) return;
              const r = await api.invoke('devices:action', device.id, d.key);
              dialogs.toast(r.ok ? 'ok' : 'err', r.ok ? `${t('dp.resetSent')}${r.note ? ` (${r.note})` : ''}` : r.error ?? t('dp.resetFailed'));
            }}>{t('dp.reset')}</button>
          </Row>
        );
      })}
    </Section>
  );
}
