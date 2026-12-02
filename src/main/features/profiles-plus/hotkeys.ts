// Global hotkeys to cycle or select profiles (Electron globalShortcut). The registrar is injected so the
// cycling logic is testable without Electron.
import type { HotkeyConfig, HotkeyStatus } from '../../../shared/app-features';
import type { Profile } from '../../../shared/types';

export interface ShortcutRegistrar {
  register(accelerator: string, cb: () => void): boolean;
  unregister(accelerator: string): void;
}

export interface HotkeyDeps {
  registrar: ShortcutRegistrar;
  /** Models of the connected devices. */
  models: () => string[];
  profilesFor: (model: string) => Profile[];
  currentId: (model: string) => string | null;
  activate: (model: string, profileId: string) => void;
  profileById: (id: string) => Profile | undefined;
}

/** Next/previous profile id in a list, wrapping around. */
export function cycle(list: Array<{ id: string }>, currentId: string | null, dir: 1 | -1): string | null {
  if (!list.length) return null;
  const i = list.findIndex((p) => p.id === currentId);
  return list[i < 0 ? (dir === 1 ? 0 : list.length - 1) : (i + dir + list.length) % list.length].id;
}

export class HotkeyManager {
  private active: string[] = [];
  constructor(private deps: HotkeyDeps) {}

  apply(cfg: HotkeyConfig): HotkeyStatus {
    for (const a of this.active) this.deps.registrar.unregister(a);
    this.active = [];
    const failed: string[] = [];
    if (!cfg.enabled) return { registered: [], failed };
    const add = (acc: string, cb: () => void) => {
      if (!acc || this.active.includes(acc)) return;
      let ok = false;
      try { ok = this.deps.registrar.register(acc, cb); } catch { ok = false; }
      if (ok) this.active.push(acc); else failed.push(acc);
    };
    add(cfg.next, () => this.step(1));
    add(cfg.previous, () => this.step(-1));
    for (const [acc, id] of Object.entries(cfg.select)) {
      add(acc, () => { const p = this.deps.profileById(id); if (p) this.deps.activate(p.model, p.id); });
    }
    return { registered: [...this.active], failed };
  }

  private step(dir: 1 | -1): void {
    for (const model of this.deps.models()) {
      const id = cycle(this.deps.profilesFor(model), this.deps.currentId(model), dir);
      if (id) this.deps.activate(model, id);
    }
  }

  dispose(): void { this.apply({ enabled: false, next: '', previous: '', select: {} }); }
}
