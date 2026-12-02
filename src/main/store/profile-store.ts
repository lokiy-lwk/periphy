// Profiles: named sets of device settings per headset model, plus
// per-application rules. Stored as JSON in the userData folder.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { AppRule, EqPreset, Profile, ProfileStoreData, SettingDescriptor, SettingValue } from '../../shared/types';
import { Emitter } from '../devices/driver';
import { JsonFile } from './json-file';

function empty(): ProfileStoreData {
  return { version: 1, profiles: [], defaults: {}, appRules: [], userPresets: {}, globals: {} };
}

export class ProfileStore {
  private file: JsonFile<ProfileStoreData>;
  readonly changes = new Emitter<ProfileStoreData>();

  constructor(dir: string) {
    this.file = new JsonFile(join(dir, 'profiles.json'), empty, (raw) => {
      const d = { ...empty(), ...(raw as Partial<ProfileStoreData>) };
      d.profiles = Array.isArray(d.profiles) ? d.profiles : [];
      d.appRules = Array.isArray(d.appRules) ? d.appRules : [];
      d.globals = d.globals && typeof d.globals === 'object' ? d.globals : {};
      d.userPresets = d.userPresets && typeof d.userPresets === 'object' ? d.userPresets : {};
      return d;
    });
  }

  private commit(): void {
    this.file.save();
    this.changes.emit(this.get());
  }

  get(): ProfileStoreData { return structuredClone(this.file.data); }

  byId(id: string): Profile | undefined { return this.file.data.profiles.find((p) => p.id === id); }

  forModel(model: string): Profile[] { return this.file.data.profiles.filter((p) => p.model === model); }

  /** Make sure a model has at least a "Default" profile, and fill in settings added later. */
  ensureDefault(model: string, descriptors: SettingDescriptor[]): Profile {
    const defaults: Record<string, SettingValue> = {};
    const globals = (this.file.data.globals[model] ??= {});
    let changed = false;
    for (const d of descriptors) {
      if (d.kind === 'action' || d.kind === 'readonly' || d.scope === 'device') continue;
      if (d.scope === 'global') { if (!(d.key in globals)) { globals[d.key] = d.default; changed = true; } }
      else defaults[d.key] = d.default;
    }
    for (const p of this.forModel(model)) {
      for (const [k, v] of Object.entries(defaults)) if (!(k in p.settings)) { p.settings[k] = v; changed = true; }
    }
    let active = this.byId(this.file.data.defaults[model] ?? '');
    if (!active) {
      active = this.forModel(model)[0];
      if (!active) {
        active = { id: randomUUID(), name: 'Default', model, settings: defaults, createdAt: Date.now(), updatedAt: Date.now() };
        this.file.data.profiles.push(active);
      }
      this.file.data.defaults[model] = active.id;
      changed = true;
    }
    if (changed) this.commit();
    return active;
  }

  globalsFor(model: string): Record<string, SettingValue> {
    return structuredClone(this.file.data.globals[model] ?? {});
  }

  setGlobals(model: string, values: Record<string, SettingValue>): void {
    this.file.data.globals[model] = { ...(this.file.data.globals[model] ?? {}), ...structuredClone(values) };
    this.commit();
  }

  /** Profile settings merged with the model's global settings. */
  effective(p: Profile): Record<string, SettingValue> {
    return { ...p.settings, ...this.globalsFor(p.model) };
  }

  defaultFor(model: string): Profile | undefined {
    return this.byId(this.file.data.defaults[model] ?? '');
  }

  create(model: string, name: string, settings: Record<string, SettingValue>): Profile {
    const p: Profile = { id: randomUUID(), name: name.trim().slice(0, 50) || 'New profile', model, settings: structuredClone(settings), createdAt: Date.now(), updatedAt: Date.now() };
    this.file.data.profiles.push(p);
    this.commit();
    return p;
  }

  update(id: string, patch: Partial<Pick<Profile, 'name' | 'settings'>>): Profile | null {
    const p = this.byId(id);
    if (!p) return null;
    if (patch.name !== undefined) p.name = patch.name.trim().slice(0, 50) || p.name;
    if (patch.settings) p.settings = { ...p.settings, ...structuredClone(patch.settings) };
    p.updatedAt = Date.now();
    this.commit();
    return structuredClone(p);
  }

  setValue(id: string, key: string, value: SettingValue): void {
    const p = this.byId(id);
    if (!p) return;
    p.settings[key] = structuredClone(value);
    p.updatedAt = Date.now();
    this.commit();
  }

  delete(id: string): boolean {
    const p = this.byId(id);
    if (!p) return false;
    if (this.forModel(p.model).length <= 1) return false; // keep at least one profile per model
    if (p.name === 'Default') return false;              // the Default profile cannot be deleted
    this.file.data.profiles = this.file.data.profiles.filter((x) => x.id !== id);
    this.file.data.appRules = this.file.data.appRules.filter((r) => r.profileId !== id);
    if (this.file.data.defaults[p.model] === id) this.file.data.defaults[p.model] = this.forModel(p.model)[0].id;
    this.commit();
    return true;
  }

  setDefault(model: string, id: string): boolean {
    const p = this.byId(id);
    if (!p || p.model !== model) return false;
    this.file.data.defaults[model] = id;
    this.commit();
    return true;
  }

  setRules(rules: AppRule[]): AppRule[] {
    this.file.data.appRules = rules
      .filter((r) => r.exe && this.byId(r.profileId))
      .map((r) => ({ id: r.id || randomUUID(), exe: r.exe.trim().toLowerCase(), profileId: r.profileId, enabled: !!r.enabled }));
    this.commit();
    return structuredClone(this.file.data.appRules);
  }

  /** Profile for `model` that an enabled rule binds to `exe`, if any. */
  ruleFor(exe: string | null, model: string): Profile | undefined {
    if (!exe) return undefined;
    for (const r of this.file.data.appRules) {
      if (!r.enabled || r.exe !== exe) continue;
      const p = this.byId(r.profileId);
      if (p?.model === model) return p;
    }
    return undefined;
  }

  userPresets(model: string): EqPreset[] { return structuredClone(this.file.data.userPresets[model] ?? []); }

  saveUserPreset(model: string, preset: EqPreset): EqPreset[] {
    const list = this.file.data.userPresets[model] ?? [];
    const p: EqPreset = { ...structuredClone(preset), name: preset.name.trim().slice(0, 40), id: preset.id || randomUUID(), builtIn: false, category: 'Custom' };
    const i = list.findIndex((x) => x.id === p.id);
    if (i >= 0) list[i] = p; else list.push(p);
    this.file.data.userPresets[model] = list;
    this.commit();
    return this.userPresets(model);
  }

  deleteUserPreset(model: string, id: string): EqPreset[] {
    this.file.data.userPresets[model] = (this.file.data.userPresets[model] ?? []).filter((p) => p.id !== id);
    this.commit();
    return this.userPresets(model);
  }

  flush(): void { this.file.flush(); }
}
