// Read-only category heuristic for hardware without a known driver.
// It only looks at enumeration data (usage page / usage / product string):
// it never opens a device and never sends a report.
import type { DeviceCategory } from '../../shared/types';

export const USAGE = {
  GENERIC_DESKTOP: 0x01,
  MOUSE: 0x02,
  JOYSTICK: 0x04,
  GAMEPAD: 0x05,
  KEYBOARD: 0x06,
  TELEPHONY: 0x0b
} as const;

export interface UsageInfo {
  interface?: number;
  usagePage?: number;
  usage?: number;
  product?: string;
}

/**
 * Guess a category from HID collections:
 * - Generic Desktop (0x01) / Mouse (0x02)    -> 'mouse'
 * - Generic Desktop (0x01) / Keyboard (0x06) -> 'keyboard'
 * - Telephony page (0x0B, headset hook/mute)  -> 'headset'
 * Gaming mice often add a keyboard collection (macros) and keyboards a mouse collection, so when
 * both are present the product name decides, then the collection on the lowest interface number.
 */
export function detectCategory(interfaces: UsageInfo[], product = ''): DeviceCategory | null {
  const name = (product || interfaces.find((i) => i.product)?.product || '').toLowerCase();
  const isGd = (i: UsageInfo, usage: number) => i.usagePage === USAGE.GENERIC_DESKTOP && i.usage === usage;
  const mice = interfaces.filter((i) => isGd(i, USAGE.MOUSE));
  const keyboards = interfaces.filter((i) => isGd(i, USAGE.KEYBOARD));
  const telephony = interfaces.some((i) => i.usagePage === USAGE.TELEPHONY);
  const gamepads = interfaces.some((i) => isGd(i, USAGE.GAMEPAD) || isGd(i, USAGE.JOYSTICK));

  if (/headset|headphone|earbud/.test(name) || (telephony && !mice.length && !keyboards.length)) return 'headset';
  if (/\b(mic|microphone)\b/.test(name)) return 'microphone';
  if (gamepads && !mice.length && !keyboards.length) return 'controller';
  if (mice.length && keyboards.length) {
    if (/mouse|mice/.test(name)) return 'mouse';
    if (/keyboard|keeb|\bkb\b/.test(name)) return 'keyboard';
    const lowest = (l: UsageInfo[]) => Math.min(...l.map((i) => i.interface ?? 99));
    return lowest(mice) <= lowest(keyboards) ? 'mouse' : 'keyboard';
  }
  if (mice.length) return 'mouse';
  if (keyboards.length) return 'keyboard';
  if (telephony) return 'headset';
  return null;
}
