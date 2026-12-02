// Registers the quick-action global shortcuts. The registrar is injected so registration,
// duplicate handling and unregistration are testable without Electron.
import type { ActionHotkeysConfig, ActionHotkeyStatus } from '../../../shared/hotkeys';
import { planActionHotkeys } from '../../../shared/hotkeys';
import { executeHotkeyAction, type HotkeyRuntime } from './actions';

export interface ShortcutRegistrar {
  register(accelerator: string, cb: () => void): boolean;
  unregister(accelerator: string): void;
}

export class ActionHotkeyManager {
  private active: string[] = [];

  constructor(private registrar: ShortcutRegistrar, private runtime: HotkeyRuntime) {}

  /** Replace every registration with the current config. Disabled configs register nothing. */
  apply(cfg: ActionHotkeysConfig, taken: Iterable<string> = []): ActionHotkeyStatus {
    this.unregisterAll();
    if (!cfg.enabled) return { registered: [], failed: [] };
    const plan = planActionHotkeys(cfg, taken);
    const failed = [...plan.failed];
    for (const binding of plan.register) {
      let ok = false;
      try {
        ok = this.registrar.register(binding.accelerator, () => {
          try {
            executeHotkeyAction(binding.action, this.runtime);
          } catch {
            // A handler failure must not take down the global shortcut dispatcher.
          }
        });
      } catch {
        ok = false;
      }
      if (ok) this.active.push(binding.accelerator);
      else failed.push({ id: binding.id, accelerator: binding.accelerator, reason: 'unavailable' });
    }
    return { registered: [...this.active], failed };
  }

  dispose(): void {
    this.unregisterAll();
  }

  private unregisterAll(): void {
    for (const accelerator of this.active) {
      try {
        this.registrar.unregister(accelerator);
      } catch {
        // Never let a platform failure escape during config changes or app quit.
      }
    }
    this.active = [];
  }
}
