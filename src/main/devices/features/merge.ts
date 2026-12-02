// Applies a pack's feature templates (device.json "features") to its protocol definition.
//
// Every template expands to standard SettingDescriptors. Each one becomes a protocol setting:
//  - no protocol setting with that key  -> the template's setting is added with no write list,
//    so the driver shows it as "stored only" (stubbed). The UI is complete before the bytes are known.
//  - a protocol setting with that key    -> the protocol is the mapping. Its explicitly set fields
//    (label, range, options, write, inferred...) win; every field it leaves out comes from the template.
// A template key whose protocol setting has a different kind is a fatal conflict.
// Nothing here can add a write: the bytes always come from protocol.json, so clamping, experimental
// gating and the vendor gates are unchanged.
import type { DeviceCategory, SettingDescriptor } from '../../../shared/types';
import { expandFeatures, type FeatureProblem, type FeatureRef } from '../../../shared/features';
import type { ProtocolAction, ProtocolDefinition, ProtocolSetting } from '../protocol/schema';

export interface FeatureMergeResult {
  def: ProtocolDefinition;
  /** Non-fatal problems (invalid features that were skipped). */
  problems: string[];
  /** Template keys with no write mapping in the protocol: shown as stored only. Informational. */
  unmapped: string[];
}

/** Template descriptor -> protocol setting shape (the descriptor's `experimental` becomes `inferred`). */
function toProtocolSetting(d: SettingDescriptor): ProtocolSetting {
  const { experimental, stubbed, ...rest } = d;
  return { ...rest, ...(experimental ? { inferred: true } : {}), ...(stubbed ? { stubbed: true } : {}) } as ProtocolSetting;
}

const defined = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Merge one template setting under an existing protocol setting (protocol wins where it sets a field). */
export function mergeSetting(template: ProtocolSetting, proto: Partial<ProtocolSetting>): ProtocolSetting {
  const merged = { ...template, ...defined(proto) } as ProtocolSetting;
  // A protocol-provided text replaces the translated template text, so the i18n key must go with it.
  if (proto.label !== undefined) delete merged.labelKey;
  if (proto.description !== undefined) delete merged.descriptionKey;
  return merged;
}

export function applyFeaturesToProtocol(def: ProtocolDefinition, refs: readonly FeatureRef[] | undefined, category: DeviceCategory): FeatureMergeResult {
  if (!refs?.length) return { def, problems: [], unmapped: [] };
  const { descriptors, problems: bad } = expandFeatures(refs, { category });
  const problems = bad.map((p: FeatureProblem) => `feature ${p.id}: ${p.message}`);
  const settings = def.settings.map((s) => ({ ...s })) as Array<Partial<ProtocolSetting>>;
  const unmapped: string[] = [];
  const actions: ProtocolAction[] = [...(def.actions ?? [])];

  for (const d of descriptors) {
    if (d.kind === 'action') {
      const id = d.key.replace(/^action:/, '');
      if (!actions.some((a) => a.id === id)) actions.push({ id, label: d.label, group: d.group, description: d.description, write: [] });
      else problems.push(`feature ${d.feature}: action "${id}" is mapped by the protocol`);
      continue;
    }
    const t = toProtocolSetting(d);
    const hits = settings.map((s, i) => (s.key === d.key ? i : -1)).filter((i) => i >= 0);
    if (!hits.length) { settings.push(t); unmapped.push(`feature ${d.feature}: "${d.key}" has no write mapping in protocol.json (stored only)`); continue; }
    // (A duplicated key is a protocol lint error reported later; every copy is merged so the lint can see it.)
    for (const i of hits) {
      const p = settings[i];
      if (p.kind !== undefined && p.kind !== d.kind) throw new Error(`setting "${d.key}" is a ${p.kind} in protocol.json but feature ${d.feature} defines it as ${d.kind}`);
      settings[i] = mergeSetting(t, p);
    }
    if (!settings[hits[0]].write?.length) unmapped.push(`feature ${d.feature}: "${d.key}" has no write mapping in protocol.json (stored only)`);
  }
  // Every protocol setting must now be complete (a protocol entry that relied on a template that is not declared is an error).
  for (const s of settings) {
    for (const f of ['label', 'group', 'kind'] as const) if (typeof s[f] !== 'string') throw new Error(`setting "${String(s.key)}" has no ${f}: declare its feature in device.json or set ${f} in protocol.json`);
    if (s.default === undefined) throw new Error(`setting "${String(s.key)}" has no default: declare its feature in device.json or set default in protocol.json`);
  }
  return { def: { ...def, settings: settings as ProtocolSetting[], actions }, problems, unmapped };
}
