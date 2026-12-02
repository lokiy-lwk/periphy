// HID hotplug detection by periodic enumeration diffing.
// node-hid has no native arrival/removal events, so we enumerate every
// `intervalMs` and only for VID/PIDs the registry cares about.
import { Emitter, type DetectedHardware, type HidInterfaceInfo } from './driver';
import { idKey } from './registry';
import { hidModule } from './hid';

export type HotplugEvent = { type: 'added'; hw: DetectedHardware } | { type: 'removed'; key: string };

export function groupInterfaces(list: HidInterfaceInfo[]): DetectedHardware[] {
  const groups = new Map<string, DetectedHardware>();
  for (const d of list) {
    const serial = d.serialNumber ?? '';
    const key = `${idKey(d.vendorId, d.productId)}:${serial || 'noserial'}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, vendorId: d.vendorId, productId: d.productId, serial, product: d.product ?? '', interfaces: [] };
      groups.set(key, g);
    }
    g.interfaces.push(d);
  }
  for (const g of groups.values()) g.interfaces.sort((a, b) => a.interface - b.interface || a.path.localeCompare(b.path));
  return [...groups.values()];
}

export class HidHotplug {
  readonly events = new Emitter<HotplugEvent>();
  private present = new Map<string, string>(); // key -> signature
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(private wanted: () => Set<string>, private intervalMs = 1500) {}

  start(): void {
    if (this.timer) return;
    void this.scan();
    this.timer = setInterval(() => void this.scan(), this.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Forget state so all present devices are re-announced on the next scan. */
  reset(): void {
    for (const key of this.present.keys()) this.events.emit({ type: 'removed', key });
    this.present.clear();
  }

  async scan(): Promise<void> {
    const hid = hidModule();
    if (!hid || this.busy) return;
    this.busy = true;
    try {
      const wanted = this.wanted();
      const all = (await hid.devicesAsync()) as HidInterfaceInfo[];
      const relevant = all.filter((d) => wanted.has(idKey(d.vendorId, d.productId)));
      const groups = groupInterfaces(relevant);
      const seen = new Set<string>();
      for (const g of groups) {
        seen.add(g.key);
        const sig = g.interfaces.map((i) => i.path).join('|');
        const prev = this.present.get(g.key);
        if (prev === sig) continue;
        if (prev !== undefined) this.events.emit({ type: 'removed', key: g.key });
        this.present.set(g.key, sig);
        this.events.emit({ type: 'added', hw: g });
      }
      for (const key of [...this.present.keys()]) {
        if (!seen.has(key)) {
          this.present.delete(key);
          this.events.emit({ type: 'removed', key });
        }
      }
    } catch {
      /* enumeration can fail transiently while devices settle */
    } finally {
      this.busy = false;
    }
  }
}
