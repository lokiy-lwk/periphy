// Derives OSD notifications by diffing successive device lists. Pure (no Electron) so it is testable.
import type { OsdKind } from '../../../shared/app-features';
import type { DeviceSummary, DpiStagesValue } from '../../../shared/types';

export interface OsdNote { kind: Exclude<OsdKind, 'custom'>; title: string; detail?: string }

interface Snap { profile: string | null; dpi: string | null; mic: boolean | null; battery: number | null; charging: boolean | null; lowShown: boolean }

function dpiOf(d: DeviceSummary): string | null {
  for (const desc of d.descriptors) {
    if (desc.kind !== 'dpiStages') continue;
    const v = d.settings[desc.key] as DpiStagesValue | undefined;
    const s = v?.stages?.[v.active];
    if (s) return `${v.active + 1}:${s.dpi}`;
  }
  return null;
}

export class OsdDiffer {
  private prev = new Map<string, Snap>();

  /**
   * @param threshold low-battery % for a device (0 = off)
   * @param profileName resolves a profile id to its display name
   */
  diff(list: DeviceSummary[], threshold: (id: string) => number, profileName: (id: string | null) => string | null): OsdNote[] {
    const notes: OsdNote[] = [];
    for (const d of list) {
      const mic = typeof d.status.extra.micMuted === 'boolean' ? d.status.extra.micMuted : null;
      const cur: Snap = { profile: d.activeProfileId, dpi: dpiOf(d), mic, battery: d.status.battery, charging: d.status.charging, lowShown: false };
      const old = this.prev.get(d.id);
      if (old) {
        cur.lowShown = old.lowShown;
        if (cur.profile && old.profile && cur.profile !== old.profile) notes.push({ kind: 'profile', title: profileName(cur.profile) ?? '', detail: d.name });
        if (cur.dpi && old.dpi && cur.dpi !== old.dpi) {
          const [stage, dpi] = cur.dpi.split(':');
          notes.push({ kind: 'dpi', title: `${dpi} DPI`, detail: `${d.name} · ${stage}` });
        }
        if (cur.mic !== null && old.mic !== null && cur.mic !== old.mic) notes.push({ kind: 'mic', title: cur.mic ? 'osd.micMuted' : 'osd.micLive', detail: d.name });
        const th = threshold(d.id);
        if (cur.battery !== null && !cur.charging && th > 0) {
          if (cur.battery <= th && !old.lowShown) { cur.lowShown = true; notes.push({ kind: 'battery', title: `${cur.battery}%`, detail: d.name }); }
          else if (cur.battery > th + 5) cur.lowShown = false;
        }
        if (cur.battery !== null && cur.battery >= 100 && (old.battery ?? 0) < 100 && cur.charging !== false) notes.push({ kind: 'charged', title: '100%', detail: d.name });
      }
      this.prev.set(d.id, cur);
    }
    for (const id of [...this.prev.keys()]) if (!list.some((d) => d.id === id)) this.prev.delete(id);
    return notes;
  }
}
