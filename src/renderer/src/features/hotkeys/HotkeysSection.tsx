import { useEffect, useState } from 'react';
import type { AppFeaturesConfig } from '../../../../shared/app-features';
import type { AcceleratorError, ActionHotkeyBinding, ActionHotkeyStatus, HotkeyAction } from '../../../../shared/hotkeys';
import { HOTKEY_ACTIONS, MAX_HOTKEY_BINDINGS, normalizeAccelerator, validateAccelerator } from '../../../../shared/hotkeys';
import { api } from '../../api';
import { Callout, Section, Select, Switch } from '../../components/ui';
import { Icon } from '../../components/icons';
import { t } from '../../i18n';

type Save = (patch: Partial<AppFeaturesConfig>) => Promise<AppFeaturesConfig>;

function validationMessage(error: AcceleratorError | null): string {
  switch (error) {
    case 'empty': return t('hk.errEmpty');
    case 'no-modifier': return t('hk.errModifier');
    case 'reserved': return t('hk.errReserved');
    case 'too-long': return t('hk.errTooLong');
    default: return t('hk.errFormat');
  }
}

function actionLabel(action: HotkeyAction): string {
  return t(`hk.action.${action}` as 'hk.action.cycleProfile');
}

export function HotkeysSection({ config, set }: { config: AppFeaturesConfig; set: Save }) {
  const [status, setStatus] = useState<ActionHotkeyStatus | null>(null);
  const [draftAction, setDraftAction] = useState<HotkeyAction>('cycleProfile');
  const [draftAccel, setDraftAccel] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => { void api.invoke('actionHotkeys:status').then(setStatus); }, [config]);

  const { enabled, bindings } = config.actionHotkeys;
  const legacy = config.hotkeys.enabled
    ? [config.hotkeys.next, config.hotkeys.previous, ...Object.keys(config.hotkeys.select)].map(normalizeAccelerator).filter((x): x is string => !!x)
    : [];

  const save = async (next: ActionHotkeyBinding[], nextEnabled = enabled) => {
    try {
      await set({ actionHotkeys: { enabled: nextEnabled, bindings: next } });
      setSaveError(null);
    } catch (e) {
      setSaveError((e as Error).message);
    }
  };

  /** Localised error for a candidate accelerator, or null when it can be saved. */
  const checkAccelerator = (raw: string, ignoreId?: string): string | null => {
    const result = validateAccelerator(raw);
    if (!result.ok) return validationMessage(result.error);
    const accelerator = result.accelerator!;
    if (bindings.some((b) => b.id !== ignoreId && normalizeAccelerator(b.accelerator) === accelerator)) return t('hk.errDuplicate');
    if (legacy.includes(accelerator)) return t('hk.errDuplicate');
    return null;
  };

  const update = (id: string, patch: Partial<ActionHotkeyBinding>) => {
    void save(bindings.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  };

  const editAccelerator = (id: string, raw: string): string | null => {
    const error = checkAccelerator(raw, id);
    if (error) return error;
    const accelerator = normalizeAccelerator(raw)!;
    if (accelerator !== bindings.find((b) => b.id === id)?.accelerator) update(id, { accelerator });
    return null;
  };

  const add = () => {
    const error = checkAccelerator(draftAccel);
    if (error) { setAddError(error); return; }
    if (bindings.length >= MAX_HOTKEY_BINDINGS) { setAddError(t('hk.errLimit', { n: MAX_HOTKEY_BINDINGS })); return; }
    const binding: ActionHotkeyBinding = {
      id: `hk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      accelerator: normalizeAccelerator(draftAccel)!, action: draftAction, enabled: true
    };
    setAddError(null);
    setDraftAccel('');
    void save([...bindings, binding]);
  };

  return (
    <Section icon="keyboard" title={t('hk.title')} lead={t('hk.lead')}>
      <div className="row">
        <div className="row-text">
          <div className="row-label"><span className="ctl-label">{t('hk.enable')}</span></div>
          <p className="row-desc">{t('hk.enableDesc')}</p>
        </div>
        <Switch label={t('hk.enable')} checked={enabled} onChange={(on) => void save(bindings, on)} />
      </div>

      {saveError && <Callout tone="danger">{saveError}</Callout>}

      {bindings.length === 0 && <p className="muted">{t('hk.empty')}</p>}

      <div className="hk-list">
        {bindings.map((binding) => (
          <BindingRow
            key={binding.id}
            binding={binding}
            onAction={(action) => update(binding.id, { action })}
            onEnabled={(on) => update(binding.id, { enabled: on })}
            onAccelerator={(raw) => editAccelerator(binding.id, raw)}
            onRemove={() => void save(bindings.filter((b) => b.id !== binding.id))}
          />
        ))}
      </div>

      <div className="hk-add">
        <Select label={t('hk.action')} hideLabel value={draftAction}
          options={HOTKEY_ACTIONS.map((a) => ({ value: a, label: actionLabel(a) }))}
          onChange={setDraftAction} />
        <input className={`af-input mono ${addError ? 'invalid' : ''}`} value={draftAccel}
          aria-label={t('hk.accelerator')} placeholder="CommandOrControl+Alt+1"
          onChange={(e) => { setDraftAccel(e.target.value); setAddError(null); }}
          onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <button type="button" className="btn small" disabled={!draftAccel.trim()} onClick={add}>
          <Icon name="plus" size={12} />{t('hk.add')}
        </button>
      </div>
      {addError && <p className="row-desc hk-error" role="alert">{addError}</p>}
      <p className="row-desc">{t('hk.hint')}</p>

      {!enabled && bindings.length > 0 && <p className="row-desc">{t('hk.offHint')}</p>}
      {enabled && status && (
        <div className="hk-status">
          <span className={`tag ${status.failed.length ? 'tag-warn' : 'tag-ok'}`}>
            {t('hk.count', { n: status.registered.length })}
          </span>
          {status.failed.length > 0 && (
            <Callout tone="warn">
              <strong>{t('hk.failed', { n: status.failed.length })}</strong>
              <ul className="plain hk-failures">
                {status.failed.map((f) => (
                  <li key={`${f.id}:${f.accelerator}`}><code className="mono">{f.accelerator || t('hk.none')}</code> — {t(`hk.reason.${f.reason}` as 'hk.reason.invalid')}</li>
                ))}
              </ul>
            </Callout>
          )}
        </div>
      )}
    </Section>
  );
}

function BindingRow({ binding, onAction, onEnabled, onAccelerator, onRemove }: {
  binding: ActionHotkeyBinding;
  onAction: (action: HotkeyAction) => void;
  onEnabled: (on: boolean) => void;
  onAccelerator: (raw: string) => string | null;
  onRemove: () => void;
}) {
  const [value, setValue] = useState(binding.accelerator);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setValue(binding.accelerator); setError(null); }, [binding.accelerator]);

  const commit = () => {
    const message = onAccelerator(value);
    setError(message);
    if (!message) setValue(normalizeAccelerator(value) ?? binding.accelerator);
  };

  return (
    <div className="hk-binding">
      <div className="hk-row">
        <Select label={t('hk.action')} hideLabel value={binding.action}
          options={HOTKEY_ACTIONS.map((a) => ({ value: a, label: actionLabel(a) }))}
          onChange={onAction} />
        <input className={`af-input mono ${error ? 'invalid' : ''}`} value={value}
          aria-label={t('hk.accelerator')} aria-invalid={!!error}
          onChange={(e) => setValue(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />
        <Switch label={t('hk.enable')} checked={binding.enabled} onChange={onEnabled} />
        <button type="button" className="btn small ghost" onClick={onRemove} aria-label={t('common.delete')} title={t('common.delete')}>
          <Icon name="trash" size={12} />
        </button>
      </div>
      {error && <p className="row-desc hk-error" role="alert">{error}</p>}
    </div>
  );
}
