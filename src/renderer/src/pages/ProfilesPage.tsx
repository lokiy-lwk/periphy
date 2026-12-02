import { useState } from 'react';
import type { AppRule, AppSettings, DeviceSummary, ForegroundInfo, Profile, ProfileStoreData } from '../../../shared/types';
import { api } from '../api';
import { useDialogs } from '../components/Dialogs';
import { Icon, type IconName } from '../components/icons';
import { IconButton, Section, Switch } from '../components/ui';
import { deviceDisplayName } from '../lib/device-state';
import { uniqueName } from '../lib/format';
import { fmtDate, t, useLang } from '../i18n';

const NAME_MAX = 50;

const CAT_ICON: Record<string, IconName> = { headset: 'headset', mouse: 'mouse', keyboard: 'keyboard', microphone: 'mic', controller: 'gamepad' };
const modelIcon = (m: string, devices: DeviceSummary[]): IconName => CAT_ICON[devices.find((d) => d.model === m)?.category ?? ''] ?? 'sliders';

interface Props { profiles: ProfileStoreData; devices: DeviceSummary[]; foreground: ForegroundInfo | null; settings: AppSettings; onOpenSettings: () => void }

export function ProfilesPage({ profiles, devices, foreground, settings, onOpenSettings }: Props) {
  const dialogs = useDialogs();
  useLang();
  const modelName = (m: string) => {
    const d = devices.find((x) => x.model === m);
    return d ? deviceDisplayName(d) : m.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  };
  const models = [...new Set([...devices.map((d) => d.model), ...profiles.profiles.map((p) => p.model)])];

  const namesFor = (m: string, exceptId?: string) => profiles.profiles.filter((p) => p.model === m && p.id !== exceptId).map((p) => p.name);
  const validate = (m: string, exceptId?: string) => (v: string) =>
    namesFor(m, exceptId).some((n) => n.toLowerCase() === v.toLowerCase()) ? t('prof.exists') : null;

  const create = async (m: string, from?: Profile) => {
    const name = await dialogs.prompt({
      title: from ? t('prof.duplicate') : t('prof.new'), label: t('prof.name'), maxLength: NAME_MAX, validate: validate(m),
      initial: uniqueName(from ? t('prof.copyName', { name: from.name }) : t('prof.new'), namesFor(m), NAME_MAX), confirmLabel: from ? t('prof.dup') : t('prof.create')
    });
    if (!name) return;
    try {
      const p = await api.invoke('profiles:create', m, name, from?.id);
      dialogs.toast('ok', t('prof.created', { name: p.name }));
    } catch (e) { dialogs.toast('err', (e as Error).message); }
  };
  const rename = async (p: Profile) => {
    const name = await dialogs.prompt({ title: t('prof.renameTitle'), label: t('prof.name'), initial: p.name, maxLength: NAME_MAX, validate: validate(p.model, p.id), confirmLabel: t('prof.rename') });
    if (name && name !== p.name) await api.invoke('profiles:update', p.id, { name });
  };
  const remove = async (p: Profile) => {
    const rules = profiles.appRules.filter((r) => r.profileId === p.id).length;
    const ok = await dialogs.confirm({
      title: t('prof.deleteTitle'), danger: true, confirmLabel: t('common.delete'),
      body: <>{t('prof.deleteBody', { name: p.name })}{rules > 0 && ` ${t('prof.deleteRules', { n: rules })}`} {t('prof.irreversible')}</>
    });
    if (!ok) return;
    if (!(await api.invoke('profiles:delete', p.id))) dialogs.toast('err', t('prof.cantDelete'));
  };

  return (
    <div className="page-scroll pg" data-shot="scroll">
      <div className="page-inner">
        <header className="pg-hero">
          <span className="pg-hero-icon"><Icon name="layers" size={26} /></span>
          <div>
            <h1>{t('prof.title')}</h1>
            <p className="lead">{t('prof.lead')}</p>
          </div>
        </header>

        {models.length === 0 && <p className="muted">{t('prof.connectFirst')}</p>}
        {models.map((m) => {
          const list = profiles.profiles.filter((p) => p.model === m);
          const activeId = devices.find((d) => d.model === m)?.activeProfileId ?? profiles.defaults[m];
          return (
            <Section key={m} icon={modelIcon(m, devices)} title={modelName(m)} className="group-list"
              aside={<button type="button" className="btn ghost small" onClick={() => void create(m)}><Icon name="plus" size={14} /> {t('prof.new')}</button>}>
              <ul className="profile-list">
                {list.map((p) => {
                  const isActive = p.id === activeId;
                  const undeletable = list.length <= 1 || p.name === 'Default';
                  const ruled = profiles.appRules.some((r) => r.profileId === p.id && r.enabled);
                  return (
                    <li key={p.id} className={isActive ? 'active' : ''}>
                      <span className={`led ${isActive ? 'on' : 'idle'}`} aria-hidden="true" />
                      <div className="profile-name">
                        <span className="name">{p.name}</span>
                        {isActive && <span className="profile-flag">{t('prof.active')}</span>}
                        {ruled && <span className="profile-flag muted"><Icon name="link" size={12} /> {t('prof.appRule')}</span>}
                      </div>
                      <span className="profile-date num">{t('prof.edited', { date: fmtDate(p.updatedAt) })}</span>
                      <div className="row-actions">
                        {!isActive && <button type="button" className="btn ghost small" onClick={() => void api.invoke('profiles:activate', m, p.id)}>{t('prof.activate')}</button>}
                        <IconButton icon="pencil" label={t('prof.renameLabel', { name: p.name })} onClick={() => void rename(p)} />
                        <IconButton icon="copy" label={t('prof.duplicateLabel', { name: p.name })} onClick={() => void create(m, p)} />
                        <IconButton icon="trash" label={undeletable ? (list.length <= 1 ? t('prof.lastCantDelete') : t('prof.defaultCantDelete')) : t('prof.deleteLabel', { name: p.name })}
                          className="danger" disabled={undeletable} onClick={() => void remove(p)} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Section>
          );
        })}

        <AppRules profiles={profiles} foreground={foreground} modelName={modelName} settings={settings} onOpenSettings={onOpenSettings} />
      </div>
    </div>
  );
}

function AppRules({ profiles, foreground, modelName, settings, onOpenSettings }: {
  profiles: ProfileStoreData; foreground: ForegroundInfo | null; modelName: (m: string) => string; settings: AppSettings; onOpenSettings: () => void;
}) {
  useLang();
  const [exe, setExe] = useState('');
  const [profileId, setProfileId] = useState('');
  const saveRules = (rules: AppRule[]) => void api.invoke('profiles:setRules', rules);
  const exeOk = /^[^\\/:*?"<>|]+\.exe$/i.test(exe.trim());

  return (
    <Section icon="link" title={t('prof.rules')} className="group-list"
      aside={!settings.appSwitching
        ? <span className="aside-note">{t('prof.switchOff')} <button type="button" className="btn link" onClick={onOpenSettings}>{t('prof.turnOn')}</button></span>
        : <span className="aside-note"><span className="led on" aria-hidden="true" /> {t('prof.switchOn')}</span>}
      lead={t('prof.rulesLead')}>
      <table className="rules">
        <thead><tr><th scope="col" className="col-on">{t('prof.colOn')}</th><th scope="col">{t('prof.colProgram')}</th><th scope="col">{t('prof.colProfile')}</th><th scope="col"><span className="sr-only">{t('prof.colActions')}</span></th></tr></thead>
        <tbody>
          {profiles.appRules.map((r) => {
            const p = profiles.profiles.find((x) => x.id === r.profileId);
            return (
              <tr key={r.id}>
                <td className="col-on"><Switch label={t('prof.ruleFor', { exe: r.exe })} checked={r.enabled} onChange={(v) => saveRules(profiles.appRules.map((x) => (x.id === r.id ? { ...x, enabled: v } : x)))} /></td>
                <td><code>{r.exe}</code></td>
                <td>{p ? <>{modelName(p.model)} <span className="muted">·</span> {p.name}</> : <span className="err">{t('prof.missing')}</span>}</td>
                <td className="col-act"><IconButton icon="trash" className="danger" label={t('prof.removeRule', { exe: r.exe })} onClick={() => saveRules(profiles.appRules.filter((x) => x.id !== r.id))} /></td>
              </tr>
            );
          })}
          {profiles.appRules.length === 0 && <tr className="empty-row"><td colSpan={4}>{t('prof.noRules')}</td></tr>}
        </tbody>
      </table>
      <form className="rule-form" onSubmit={(e) => {
        e.preventDefault();
        if (!exeOk || !profileId) return;
        saveRules([...profiles.appRules, { id: '', exe: exe.trim().toLowerCase(), profileId, enabled: true }]);
        setExe(''); setProfileId('');
      }}>
        <div className="field">
          <label className="ctl-label" htmlFor="rule-exe">{t('prof.colProgram')}</label>
          <input id="rule-exe" className="text-input" placeholder="game.exe" value={exe} onChange={(e) => setExe(e.target.value)} aria-invalid={exe !== '' && !exeOk}
            aria-describedby="rule-fg" />
          <span className="field-hint" id="rule-fg">
            {t('prof.inFront')} <code>{foreground?.exe ?? t('prof.unknown')}</code>
            {foreground?.exe && <> <button type="button" className="btn link" onClick={() => setExe(foreground.exe!)}>{t('prof.useIt')}</button></>}
          </span>
        </div>
        <div className="field">
          <label className="ctl-label" htmlFor="rule-profile">{t('prof.colProfile')}</label>
          <div className="select-wrap">
            <select id="rule-profile" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
              <option value="">{t('prof.choose')}</option>
              {profiles.profiles.map((p) => <option key={p.id} value={p.id}>{modelName(p.model)} · {p.name}</option>)}
            </select>
            <Icon name="chevron" size={14} className="select-caret" />
          </div>
          <span className="field-hint">&nbsp;</span>
        </div>
        <button type="submit" className="btn" disabled={!exeOk || !profileId}><Icon name="plus" size={14} /> {t('prof.addRule')}</button>
      </form>
    </Section>
  );
}
