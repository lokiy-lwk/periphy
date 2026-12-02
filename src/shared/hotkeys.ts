// Action hotkeys: Electron accelerator parsing/normalisation and the persisted binding shape.
// Pure and shared by the main process (config sanitiser, registrar) and the Settings UI.

/** Actions a global shortcut can trigger. */
export const HOTKEY_ACTIONS = ['cycleProfile', 'mute', 'toggleLighting', 'toggleWindow'] as const;
export type HotkeyAction = (typeof HOTKEY_ACTIONS)[number];

export function isHotkeyAction(v: unknown): v is HotkeyAction {
  return typeof v === 'string' && (HOTKEY_ACTIONS as readonly string[]).includes(v);
}

export interface ActionHotkeyBinding {
  id: string;
  /** Normalised Electron accelerator, e.g. "CommandOrControl+Alt+1". Never empty in stored config. */
  accelerator: string;
  action: HotkeyAction;
  enabled: boolean;
}

export interface ActionHotkeysConfig {
  enabled: boolean;
  bindings: ActionHotkeyBinding[];
}

export type HotkeyFailureReason =
  | 'empty' | 'invalid' | 'no-modifier' | 'reserved' | 'duplicate' | 'unavailable';

export interface ActionHotkeyFailure {
  id: string;
  accelerator: string;
  reason: HotkeyFailureReason;
}

export interface ActionHotkeyStatus {
  registered: string[];
  failed: ActionHotkeyFailure[];
}

export const MAX_HOTKEY_BINDINGS = 32;
export const MAX_ACCELERATOR_LENGTH = 60;

const MODIFIERS: Record<string, string> = {
  commandorcontrol: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  commandorctrl: 'CommandOrControl',
  command: 'Command',
  cmd: 'Command',
  control: 'Control',
  ctrl: 'Control',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  super: 'Super',
  meta: 'Super',
  win: 'Super',
  windows: 'Super'
};
const MODIFIER_ORDER = ['CommandOrControl', 'Command', 'Control', 'Alt', 'Shift', 'Super'];

const NAMED_KEYS: Record<string, string> = {
  plus: 'Plus', space: 'Space', spacebar: 'Space', tab: 'Tab', capslock: 'Capslock', numlock: 'Numlock',
  scrolllock: 'Scrolllock', backspace: 'Backspace', delete: 'Delete', del: 'Delete', insert: 'Insert', ins: 'Insert',
  return: 'Return', enter: 'Enter', up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End',
  pageup: 'PageUp', pagedown: 'PageDown', escape: 'Escape', esc: 'Escape', printscreen: 'PrintScreen',
  volumeup: 'VolumeUp', volumedown: 'VolumeDown', volumemute: 'VolumeMute',
  medianexttrack: 'MediaNextTrack', mediaprevioustrack: 'MediaPreviousTrack',
  mediastop: 'MediaStop', mediaplaypause: 'MediaPlayPause',
  numdec: 'numdec', numadd: 'numadd', numsub: 'numsub', nummult: 'nummult', numdiv: 'numdiv',
  num0: 'num0', num1: 'num1', num2: 'num2', num3: 'num3', num4: 'num4',
  num5: 'num5', num6: 'num6', num7: 'num7', num8: 'num8', num9: 'num9'
};
const PUNCTUATION: Record<string, true> = Object.fromEntries('!"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~'.split('').map((c) => [c, true]));
/** Keys that are meaningful without a modifier. Bare letters/digits would swallow normal typing. */
const STANDALONE_KEYS: Record<string, true> = Object.fromEntries([
  ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
  'VolumeUp', 'VolumeDown', 'VolumeMute', 'MediaNextTrack', 'MediaPreviousTrack', 'MediaStop', 'MediaPlayPause'
].map((k) => [k, true]));

/** Combinations the OS/desktop reserves; registering them either fails or steals a system action. */
const RESERVED: Record<string, true> = Object.fromEntries([
  'Alt+F4', 'Alt+Tab', 'Alt+Shift+Tab', 'Super+Tab',
  'Control+Alt+Delete', 'CommandOrControl+Alt+Delete',
  'Control+Shift+Escape', 'CommandOrControl+Shift+Escape',
  'Super+L', 'Super+D', 'Super+E', 'Super+R', 'Super+Space'
].map((a) => [a, true]));

const lookup = <T>(table: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

export type AcceleratorError = 'empty' | 'invalid' | 'no-modifier' | 'reserved' | 'too-long';

export interface AcceleratorResult {
  ok: boolean;
  /** Canonical form when valid, otherwise null. */
  accelerator: string | null;
  error: AcceleratorError | null;
}

function normalizeKey(raw: string): string | null {
  const key = raw.trim();
  if (!key) return null;
  if (/^[a-zA-Z]$/.test(key)) return key.toUpperCase();
  if (/^[0-9]$/.test(key)) return key;
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(key)) return key.toUpperCase();
  const named = lookup(NAMED_KEYS, key.toLowerCase());
  if (named) return named;
  if (key.length === 1 && lookup(PUNCTUATION, key)) return key;
  return null;
}

/**
 * Parse and canonicalise an Electron accelerator. Modifier synonyms and key casing are
 * normalised (ctrl -> Control, cmdorctrl -> CommandOrControl, f10 -> F10) so duplicates are
 * detected regardless of how the user typed them.
 */
export function validateAccelerator(raw: unknown): AcceleratorResult {
  const input = typeof raw === 'string' ? raw.trim() : '';
  if (!input) return { ok: false, accelerator: null, error: 'empty' };
  if (input.length > MAX_ACCELERATOR_LENGTH) return { ok: false, accelerator: null, error: 'too-long' };

  const parts = input.split('+').map((p) => p.trim());
  if (parts.length > 5 || parts.some((p) => !p)) {
    return { ok: false, accelerator: null, error: 'invalid' };
  }

  const mods = new Set<string>();
  let key: string | null = null;
  for (const part of parts) {
    const mod = lookup(MODIFIERS, part.toLowerCase());
    if (mod) {
      // "Command+Control" is legitimate; a repeated synonym ("Ctrl+Control") is not.
      if (mods.has(mod)) return { ok: false, accelerator: null, error: 'invalid' };
      mods.add(mod);
      continue;
    }
    const k = normalizeKey(part);
    if (!k || key) return { ok: false, accelerator: null, error: 'invalid' };
    key = k;
  }
  if (!key) return { ok: false, accelerator: null, error: 'invalid' };

  const accelerator = [
    ...MODIFIER_ORDER.filter((m) => mods.has(m)),
    key
  ].join('+');
  if (lookup(RESERVED, accelerator)) return { ok: false, accelerator: null, error: 'reserved' };
  if (!mods.size && !lookup(STANDALONE_KEYS, key)) return { ok: false, accelerator: null, error: 'no-modifier' };
  return { ok: true, accelerator, error: null };
}

/** Canonical accelerator, or null when invalid. */
export function normalizeAccelerator(raw: unknown): string | null {
  return validateAccelerator(raw).accelerator;
}

export interface PlannedHotkeys {
  register: ActionHotkeyBinding[];
  failed: ActionHotkeyFailure[];
}

/**
 * Decide which bindings would be registered. Invalid, reserved and duplicate accelerators are
 * reported instead of being handed to globalShortcut. `taken` lists accelerators already used by
 * other features (normalised by the caller or here).
 */
export function planActionHotkeys(
  cfg: ActionHotkeysConfig,
  taken: Iterable<string> = []
): PlannedHotkeys {
  const used = new Set<string>();
  for (const t of taken) {
    const n = normalizeAccelerator(t);
    if (n) used.add(n);
  }
  const register: ActionHotkeyBinding[] = [];
  const failed: ActionHotkeyFailure[] = [];
  const ids = new Set<string>();
  for (const b of cfg.bindings) {
    const id = typeof b.id === 'string' ? b.id : '';
    const accelerator = typeof b.accelerator === 'string' ? b.accelerator : '';
    if (!b.enabled) continue;
    if (!id || ids.has(id)) {
      failed.push({ id, accelerator, reason: 'invalid' });
      continue;
    }
    ids.add(id);
    if (!isHotkeyAction(b.action)) {
      failed.push({ id, accelerator, reason: 'invalid' });
      continue;
    }
    const v = validateAccelerator(accelerator);
    if (!v.ok || !v.accelerator) {
      failed.push({ id, accelerator, reason: v.error === 'no-modifier' ? 'no-modifier' : v.error === 'reserved' ? 'reserved' : v.error === 'empty' ? 'empty' : 'invalid' });
      continue;
    }
    if (used.has(v.accelerator)) {
      failed.push({ id, accelerator: v.accelerator, reason: 'duplicate' });
      continue;
    }
    used.add(v.accelerator);
    register.push({ id, accelerator: v.accelerator, action: b.action, enabled: true });
  }
  return { register, failed };
}

