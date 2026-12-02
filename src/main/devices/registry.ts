// Driver registry keyed by "vvvv:pppp" (lower-case hex VID:PID).
import type { DeviceCategory } from '../../shared/types';
import type { DetectedHardware, DriverFactory } from './driver';

export function idKey(vendorId: number, productId: number): string {
  return `${vendorId.toString(16).padStart(4, '0')}:${productId.toString(16).padStart(4, '0')}`;
}

export class DriverRegistry {
  private byId = new Map<string, DriverFactory[]>();

  register(factory: DriverFactory): void {
    for (const { vendorId, productId } of factory.ids) {
      const k = idKey(vendorId, productId);
      const list = this.byId.get(k) ?? [];
      // later registrations win (e.g. a user-supplied protocol overrides a bundled one)
      list.unshift(factory);
      this.byId.set(k, list);
    }
  }

  unregister(driverId: string): void {
    for (const [k, list] of this.byId) {
      const next = list.filter((f) => f.driverId !== driverId);
      if (next.length) this.byId.set(k, next);
      else this.byId.delete(k);
    }
  }

  has(vendorId: number, productId: number): boolean {
    return this.byId.has(idKey(vendorId, productId));
  }

  find(hw: DetectedHardware): DriverFactory | null {
    const list = this.byId.get(idKey(hw.vendorId, hw.productId)) ?? [];
    return list.find((f) => f.detect(hw)) ?? null;
  }

  /** Category declared by the first registered factory for this VID:PID (null if none declares one). */
  categoryFor(vendorId: number, productId: number): DeviceCategory | null {
    return (this.byId.get(idKey(vendorId, productId)) ?? []).find((f) => f.category)?.category ?? null;
  }

  keys(): string[] {
    return [...this.byId.keys()];
  }

  factories(): DriverFactory[] {
    return [...new Set([...this.byId.values()].flat())];
  }
}
