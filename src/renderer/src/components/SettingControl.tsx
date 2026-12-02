// Generic control for one setting descriptor (used for anything without a dedicated widget).
import type { ReactNode } from 'react';
import type { SettingDescriptor, SettingValue } from '../../../shared/types';
import { Badge, Select, Slider, Switch } from './ui';
import { ColorZones, DpiStages, Keymap } from './CategoryControls';
import { Icon, settingIcon, type IconName } from './icons';
import { getLang, t, tMaybe, useLang } from '../i18n';
import { LABELS_FR } from '../i18n/labels.fr';

/** Translate a descriptor string declared in English by a pack or driver; unknown strings pass through. */
export function tLabel(s: string): string {
  return getLang() === 'fr' ? LABELS_FR[s] ?? s : s;
}

interface Props {
  d: SettingDescriptor;
  value: SettingValue | undefined;
  onChange: (v: SettingValue) => void;
  /** Writes are held back until Experimental commands are enabled. */
  heldBack?: boolean;
  /** The group already shows the Experimental marker. */
  hideExp?: boolean;
}

export function Badges({ d, heldBack, hideExp }: { d: SettingDescriptor; heldBack?: boolean; hideExp?: boolean }) {
  // "Experimental" is said once in the device notice, not on every row.
  const exp = false && !!d.experimental && !d.stubbed && !hideExp;
  const any = exp || d.stubbed || d.scope === 'global' || d.scope === 'device';
  if (!any) return null;
  return (
    <span className="tags">
      {exp && <Badge kind="exp" title={heldBack ? t('ui.expTipHeld') : t('ui.expTip')}>{t('ui.exp')}</Badge>}
      {d.stubbed && <Badge kind="stub" title={t('ui.storedTip')}>{t('ui.stored')}</Badge>}
      {d.scope === 'global' && <Badge kind="neutral" title={t('ui.allTip')}>{t('ui.allProfiles')}</Badge>}
      {d.scope === 'device' && <Badge kind="neutral" title={t('ui.liveTip')}>{t('ui.live')}</Badge>}
    </span>
  );
}

/** Label + markers + description on the left, the control on the right. */
export function Row({ label, labelId, htmlFor, tags, desc, children, stack, icon }: {
  label: ReactNode; labelId?: string; htmlFor?: string; tags?: ReactNode; desc?: ReactNode; children: ReactNode; stack?: boolean; icon?: IconName;
}) {
  return (
    <div className={`row ${stack ? 'stack' : ''}`}>
      <div className="row-text">
        <div className="row-label">
          {icon && <span className="row-icon"><Icon name={icon} size={16} /></span>}
          {htmlFor ? <label htmlFor={htmlFor} id={labelId} className="ctl-label">{label}</label> : <span id={labelId} className="ctl-label">{label}</span>}
          {tags}
        </div>
        {desc && <p className="row-desc">{desc}</p>}
      </div>
      <div className="row-ctl">{children}</div>
    </div>
  );
}

/** Feature-template descriptors carry i18n keys (`feat.*`); use the translation when it exists, else the English label. */
function localize(d: SettingDescriptor): SettingDescriptor {
  const label = (d.labelKey && tMaybe(d.labelKey)) || tLabel(d.label);
  const description = (d.descriptionKey && tMaybe(d.descriptionKey)) || (d.description ? tLabel(d.description) : d.description);
  return { ...d, label, description, options: d.options?.map((o) => ({ ...o, label: tLabel(o.label) })),
    zones: d.zones && { ...d.zones, zones: d.zones.zones.map((z) => ({ ...z, label: tLabel(z.label) })) },
    keymap: d.keymap && { ...d.keymap, inputs: d.keymap.inputs.map((i) => ({ ...i, label: tLabel(String(i.label)) })), actions: d.keymap.actions.map((a) => ({ ...a, label: tLabel(String(a.label)) })) } };
}

export function SettingControl(props: Props) {
  useLang();
  const { value, onChange, heldBack, hideExp } = props;
  const d = localize(props.d);
  const v = value ?? d.default;
  const tags = <Badges d={d} heldBack={heldBack} hideExp={hideExp} />;
  const labelId = `lbl-${d.key}`;
  switch (d.kind) {
    case 'slider':
      return (
        <div className="row row-fader">
          <Slider label={d.label} adornment={tags} icon={<Icon name={settingIcon(d.key, d.kind)} size={16} />} value={Number(v)} min={d.min ?? 0} max={d.max ?? 100} step={d.step ?? 1} unit={d.unit} onCommit={onChange} />
          {d.description && <p className="row-desc">{d.description}</p>}
        </div>
      );
    case 'toggle':
      return (
        <Row label={d.label} labelId={labelId} tags={tags} desc={d.description} icon={settingIcon(d.key, d.kind)}>
          <Switch label={d.label} checked={Boolean(v)} onChange={onChange} />
        </Row>
      );
    case 'select':
      return (
        <Row label={d.label} labelId={labelId} tags={tags} desc={d.description} icon={settingIcon(d.key, d.kind)}>
          <Select label={d.label} hideLabel value={v as string | number} options={d.options ?? []} onChange={onChange} />
        </Row>
      );
    case 'color': {
      const hex = typeof v === 'string' ? v : '#ffffff';
      return (
        <Row label={d.label} labelId={labelId} tags={tags} desc={d.description} icon={settingIcon(d.key, d.kind)}>
          <label className="swatch" style={{ ['--swatch' as string]: hex }}>
            <input type="color" aria-labelledby={labelId} value={hex} onChange={(e) => onChange(e.target.value)} />
            <span className="swatch-chip" aria-hidden="true" />
            <span className="swatch-hex num" aria-hidden="true">{hex.toUpperCase()}</span>
          </label>
        </Row>
      );
    }
    case 'dpiStages':
      return <div className="row stack"><div className="row-label"><span className="row-icon"><Icon name={settingIcon(d.key, d.kind)} size={16} /></span><span className="ctl-label">{d.label}</span>{tags}</div><DpiStages d={d} value={value} onChange={onChange} /></div>;
    case 'colorZones':
      return <div className="row stack"><div className="row-label"><span className="row-icon"><Icon name={settingIcon(d.key, d.kind)} size={16} /></span><span className="ctl-label">{d.label}</span>{tags}</div>{d.description && <p className="row-desc">{d.description}</p>}<ColorZones d={d} value={value} onChange={onChange} /></div>;
    case 'keymap':
      return <div className="row stack"><div className="row-label"><span className="row-icon"><Icon name={settingIcon(d.key, d.kind)} size={16} /></span><span className="ctl-label">{d.label}</span>{tags}</div><Keymap d={d} value={value} onChange={onChange} /></div>;
    case 'readonly':
      return (
        <Row label={d.label} labelId={labelId} tags={tags} desc={d.description} icon={settingIcon(d.key, d.kind)}>
          <span className="readout">{String(v ?? '') || t('ui.noValue')}</span>
        </Row>
      );
    default:
      // A control kind this build does not know (a newer pack): show the stored value read-only instead of nothing.
      return (
        <Row label={d.label} labelId={labelId} tags={tags} desc={d.description} icon={settingIcon(d.key, d.kind)}>
          <span className="readout">{typeof v === 'object' ? JSON.stringify(v).slice(0, 80) : String(v ?? '')}</span>
        </Row>
      );
  }
}
