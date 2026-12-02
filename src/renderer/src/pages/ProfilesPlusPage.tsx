import { useEffect, useState } from 'react';
import type { GameEntry, GameScanResult, HotkeyStatus } from '../../../shared/app-features';
import type { AppRule, DeviceSummary, ProfileStoreData } from '../../../shared/types';
import { api } from '../api';
import { useDialogs } from '../components/Dialogs';
import { Icon } from '../components/icons';
import { Badge, Callout, Section, Select, Switch } from '../components/ui';
import { deviceDisplayName } from '../lib/device-state';
import { useFeatures } from '../features/useFeatures';
import { t } from '../i18n';

export function ProfilesPlusPage({ profiles, devices }: { profiles: ProfileStoreData; devices: DeviceSummary[] }) {
  const dialogs = useDialogs();
  const { config, set } = useFeatures();
  const [scan, setScan] = useState<GameScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [hk, setHk] = useState<HotkeyStatus | null>(null);
  const [target, setTarget] = useState<string>(profiles.profiles[0]?.id ?? '');
  useEffect(() => { void api.invoke('hotkeys:status').then(setHk); }, [config?.hotkeys]);
  useEffect(() => { if (!profiles.profiles.some((p) => p.id === target)) setTarget(profiles.profiles[0]?.id ?? ''); }, [profiles, target]);

  const label = (id: string) => {
    const p = profiles.profiles.find((x) => x.id === id);
    if (!p) return id;
    const d = devices.find((x) => x.model === p.model);
    return `${p.name} · ${d ? deviceDisplayName(d) : p.model}`;
  };

  const doExport = async (id: string) => {
    const r = await api.invoke('profilesPlus:export', id);
    if (r.ok) dialogs.toast('ok', t('pp.exported'));
    else if (!r.canceled) dialogs.toast('err', r.error ?? '');
  };
  const doImport = async () => {
    const r = await api.invoke('profilesPlus:import');
    if (r.ok && r.profile) dialogs.toast('ok', t('pp.imported', { name: r.profile.name }));
    else if (!r.canceled) dialogs.toast('err', t('pp.importFailed', { error: r.error ?? '' }));
  };
  const doScan = async () => { setScanning(true); try { setScan(await api.invoke('games:scan')); } finally { setScanning(false); } };

  const addRule = async (g: GameEntry, exe: string) => {
    if (!target) return;
    if (profiles.appRules.some((r) => r.exe === exe && r.profileId === target)) { dialogs.toast('err', t('pp.ruleExists')); return; }
    const rule: AppRule = { id: '', exe, profileId: target, enabled: true };
    await api.invoke('profiles:setRules', [...profiles.appRules, rule]);
    dialogs.toast('ok', t('pp.ruleAdded', { exe, game: g.name }));
  };

  const profileOpts = profiles.profiles.map((p) => ({ value: p.id, label: label(p.id) }));
  const none = { value: '', label: t('pp.none') };

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <header className="page-head">
          <h1>{t('pp.title')}</h1>
          <p className="lead">{t('pp.lead')}</p>
        </header>

        <Section title={t('pp.share')} lead={t('pp.shareLead')}>
          <div className="af-actions">
            <button type="button" className="btn primary" onClick={() => void doImport()}><Icon name="download" size={14} />{t('pp.import')}</button>
            {profileOpts.length > 0 && (
              <>
                <Select label={t('pp.profile')} hideLabel value={target} options={profileOpts} onChange={setTarget} />
                <button type="button" className="btn" disabled={!target} onClick={() => void doExport(target)}><Icon name="upload" size={14} />{t('pp.export')}</button>
              </>
            )}
          </div>
          <p className="row-desc">{t('pp.fileNote')}</p>
        </Section>

        <Section title={t('pp.games')} lead={t('pp.gamesLead')}>
          <div className="af-actions">
            <button type="button" className="btn" disabled={scanning} onClick={() => void doScan()}><Icon name="search" size={14} />{scanning ? t('pp.scanning') : t('pp.scan')}</button>
            {profileOpts.length > 0 && <Select label={t('pp.ruleTarget')} value={target} options={profileOpts} onChange={setTarget} />}
          </div>
          {scan && scan.games.length === 0 && <p className="muted">{t('pp.noGames')}</p>}
          {scan && scan.games.length > 0 && (
            <ul className="af-games">
              {scan.games.map((g) => (
                <li key={g.id} className="af-game">
                  <div className="af-game-head"><strong>{g.name}</strong><Badge kind="neutral">{g.launcher === 'steam' ? 'Steam' : 'Epic'}</Badge></div>
                  <div className="af-game-exes">
                    {g.exes.length === 0 && <span className="muted">{t('pp.noExe')}</span>}
                    {g.exes.map((exe) => (
                      <button key={exe} type="button" className="btn small" disabled={!target} onClick={() => void addRule(g, exe)} title={t('pp.addRule')}>
                        <Icon name="plus" size={12} />{exe}
                      </button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {scan?.errors.length ? <Callout tone="warn">{t('pp.scanErrors', { n: scan.errors.length })}</Callout> : null}
        </Section>

        <Section title={t('pp.hotkeys')} lead={t('pp.hotkeysLead')}>
          {config && (
            <>
              <div className="row">
                <div className="row-text"><div className="row-label"><span className="ctl-label">{t('pp.hotkeysEnable')}</span></div></div>
                <Switch label={t('pp.hotkeysEnable')} checked={config.hotkeys.enabled} onChange={(enabled) => void set({ hotkeys: { ...config.hotkeys, enabled } })} />
              </div>
              <div className="af-fields">
                <label className="af-field"><span className="ctl-label">{t('pp.next')}</span>
                  <input className="af-input mono" defaultValue={config.hotkeys.next} onBlur={(e) => void set({ hotkeys: { ...config.hotkeys, next: e.target.value.trim() } })} /></label>
                <label className="af-field"><span className="ctl-label">{t('pp.prev')}</span>
                  <input className="af-input mono" defaultValue={config.hotkeys.previous} onBlur={(e) => void set({ hotkeys: { ...config.hotkeys, previous: e.target.value.trim() } })} /></label>
              </div>
              <SelectKeys profiles={profiles} label={label} select={config.hotkeys.select} none={none} onChange={(select) => void set({ hotkeys: { ...config.hotkeys, select } })} />
              {hk?.failed.length ? <Callout tone="warn">{t('pp.hotkeyFailed', { keys: hk.failed.join(', ') })}</Callout> : null}
              <p className="row-desc">{t('pp.accelHint')}</p>
            </>
          )}
        </Section>
      </div>
    </div>
  );
}

/** Rows "accelerator -> profile" for direct selection hotkeys. */
function SelectKeys({ profiles, label, select, onChange, none }: {
  profiles: ProfileStoreData; label: (id: string) => string; select: Record<string, string>; onChange: (s: Record<string, string>) => void; none: { value: string; label: string };
}) {
  const [acc, setAcc] = useState('');
  const [pid, setPid] = useState('');
  const opts = [none, ...profiles.profiles.map((p) => ({ value: p.id, label: label(p.id) }))];
  return (
    <div className="af-select-keys">
      <h3 className="sub-head">{t('pp.direct')}</h3>
      {Object.entries(select).map(([a, id]) => (
        <div key={a} className="af-step"><code className="mono">{a}</code><span>{label(id)}</span>
          <button type="button" className="btn small ghost" onClick={() => { const c = { ...select }; delete c[a]; onChange(c); }}><Icon name="x" size={12} />{t('common.delete')}</button></div>
      ))}
      <div className="af-actions">
        <input className="af-input mono" placeholder="CommandOrControl+Alt+1" aria-label={t('pp.accelerator')} value={acc} onChange={(e) => setAcc(e.target.value)} />
        <Select label={t('pp.profile')} hideLabel value={pid} options={opts} onChange={setPid} />
        <button type="button" className="btn" disabled={!acc.trim() || !pid} onClick={() => { onChange({ ...select, [acc.trim()]: pid }); setAcc(''); setPid(''); }}>{t('pp.addHotkey')}</button>
      </div>
    </div>
  );
}
