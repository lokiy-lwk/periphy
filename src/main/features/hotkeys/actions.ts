// Action -> runtime dispatch for the quick-action hotkeys. Kept free of Electron so the mapping is
// testable with plain functions.
import type { HotkeyAction } from '../../../shared/hotkeys';

export interface HotkeyRuntime {
  cycleProfile: () => void;
  mute: () => void;
  toggleLighting: () => void;
  toggleWindow: () => void;
}

export const HOTKEY_ACTION_HANDLERS: Record<HotkeyAction, keyof HotkeyRuntime> = {
  cycleProfile: 'cycleProfile',
  mute: 'mute',
  toggleLighting: 'toggleLighting',
  toggleWindow: 'toggleWindow'
};

/** Run the handler for `action`; returns false (and does nothing) for unknown actions. */
export function executeHotkeyAction(action: unknown, runtime: HotkeyRuntime): boolean {
  if (typeof action !== 'string' || !Object.hasOwn(HOTKEY_ACTION_HANDLERS, action)) return false;
  runtime[HOTKEY_ACTION_HANDLERS[action as HotkeyAction]]();
  return true;
}
