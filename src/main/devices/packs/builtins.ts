// Builtin driver ids a device pack may name in device.json ({ type: 'builtin', id }).
// A pack never ships code: it only selects one of these drivers and supplies the USB ids / metadata.
import type { DriverFactory } from '../driver';
import { usbAudioFactory, USB_AUDIO_MODELS, type UsbAudioModel } from '../drivers/usb-audio-driver';
import { razerKrakenFactory } from '../drivers/razer-kraken-driver';
import { SINOWEALTH_MODELS, sinowealthFactories } from '../drivers/sinowealth-mouse-driver';
import { parseRazerHidOptions, razerHidFactories } from '../drivers/razer-hid-driver';
import { logitechHidppFactories, parseLogitechHidppOptions } from '../drivers/logitech-hidpp-driver';
import { logitechHidpp10Factories, parseLogitechHidpp10Options } from '../drivers/logitech-hidpp10-driver';
import { wootingRgbFactories } from '../drivers/wooting-rgb-driver';
import type { BuiltinDriverId, PackManifest } from './load';

const RAZER = 0x1532;
const LOGITECH = 0x046d;
const WOOTING = 0x31e3;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Build the driver factories for a builtin pack. Throws a friendly Error when the pack does not fit the driver. */
export function builtinFactories(m: PackManifest): DriverFactory[] {
  const id = (m.driver as { id: BuiltinDriverId }).id;
  const ids = m.usb.filter((u) => u.role !== 'bootloader');
  if (id === 'builtin:razer-kraken-v3-pro') {
    // The Razer serial driver is bound to the models the app already knows; a pack cannot point it at other hardware.
    const models = USB_AUDIO_MODELS.filter((x) => x.vendorId === RAZER && ids.some((u) => u.vendorId === x.vendorId && u.productId === x.productId));
    if (!models.length) throw new Error('builtin:razer-kraken-v3-pro only supports the Razer Kraken V3 Pro (0x1532:0x052c)');
    return models.map(razerKrakenFactory);
  }
  if (id === 'builtin:razer-hid') {
    if (ids.some((u) => u.vendorId !== RAZER)) throw new Error('builtin:razer-hid only drives Razer (0x1532) devices');
    if (m.category !== 'mouse' && m.category !== 'keyboard') throw new Error('builtin:razer-hid supports mice and keyboards');
    const opts = parseRazerHidOptions((m.driver as { options?: unknown }).options);
    return razerHidFactories({ id: m.id, name: m.name, model: `razer_${m.id.replace(/-/g, '_')}`, category: m.category, features: m.features ?? [] }, ids, opts);
  }
  if (id === 'builtin:logitech-hidpp') {
    if (ids.some((u) => u.vendorId !== LOGITECH)) throw new Error('builtin:logitech-hidpp only drives Logitech (0x046d) devices');
    if (m.category !== 'mouse' && m.category !== 'keyboard') throw new Error('builtin:logitech-hidpp supports mice and keyboards');
    const opts = parseLogitechHidppOptions((m.driver as { options?: unknown }).options, m.category);
    return logitechHidppFactories({ id: m.id, name: m.name, model: `logitech_${m.id.replace(/-/g, '_')}`, category: m.category, features: m.features ?? [] }, ids, opts);
  }
  if (id === 'builtin:logitech-hidpp10') {
    if (ids.some((u) => u.vendorId !== LOGITECH)) throw new Error('builtin:logitech-hidpp10 only drives Logitech (0x046d) devices');
    if (m.category !== 'mouse' && m.category !== 'keyboard') throw new Error('builtin:logitech-hidpp10 supports mice and keyboards');
    const opts = parseLogitechHidpp10Options(m.driver.type === 'builtin' ? m.driver.options : undefined);
    return logitechHidpp10Factories({ id: m.id, name: m.name, model: `logitech_${m.id.replace(/-/g, '_')}`, category: m.category, features: m.features ?? [] }, ids, opts);
  }
  if (id === 'builtin:sinowealth-mouse') {
    // Only USB ids whose config size has been confirmed (SINOWEALTH_MODELS) may use the config writer.
    const known = ids.filter((u) => SINOWEALTH_MODELS.some((x) => x.vendorId === u.vendorId && x.productId === u.productId));
    if (!known.length) throw new Error(`builtin:sinowealth-mouse supports ${SINOWEALTH_MODELS.map((x) => `0x${x.vendorId.toString(16)}:0x${x.productId.toString(16).padStart(4, '0')}`).join(', ')}; add the new id to SINOWEALTH_MODELS after checking its config size`);
    return sinowealthFactories({ id: m.id, name: m.name, model: `sinowealth_${m.id.replace(/-/g, '_')}` }, known);
  }
  if (id === 'builtin:wooting-rgb') {
    if (ids.some((u) => u.vendorId !== WOOTING)) throw new Error('builtin:wooting-rgb only drives Wooting (0x31e3) devices');
    if (m.category !== 'keyboard') throw new Error('builtin:wooting-rgb supports keyboards only');
    const onConfigPage = ids.find((u) => u.usagePage === 0xff55);
    if (!onConfigPage) throw new Error('builtin:wooting-rgb needs the ARM command collection: set the usb entry "usagePage": "0xff55" (and interface 2 when known)');
    return wootingRgbFactories({ id: m.id, name: m.name, model: `wooting_${m.id.replace(/-/g, '_')}`, category: 'keyboard', features: m.features ?? [] }, [{ vendorId: onConfigPage.vendorId, productId: onConfigPage.productId }]);
  }
  // builtin:usb-audio: vendor-command-free, never opens HID interfaces.
  return ids.map((u): DriverFactory => {
    const model: UsbAudioModel = {
      driverId: `usbaudio:${m.id}:${u.productId.toString(16)}`, name: m.name, model: m.id.replace(/-/g, '_'),
      vendorId: u.vendorId, productId: u.productId, category: m.category, imageKey: m.imageKey, endpointName: new RegExp(escapeRe(m.name), 'i')
    };
    return usbAudioFactory(model);
  });
}
