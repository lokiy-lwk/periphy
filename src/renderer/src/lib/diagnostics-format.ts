// Pure formatting helpers for the HID diagnostics page.
import type { HidRepeatedFrame } from '../../../shared/app-features';

/** Human byte count with binary units. Deterministic: 1024 -> "1.00 kB". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

/** Compact elapsed time. Null/negative input renders an em dash. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes} min ${String(seconds).padStart(2, '0')} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`;
}

export function hexByte(value: number): string {
  return (value & 0xff).toString(16).padStart(2, '0').toUpperCase();
}

/** Classic offset | hex | ASCII dump, one line per `bytesPerLine` bytes. */
export function hexDump(bytes: readonly number[], bytesPerLine = 16): string {
  if (!bytes.length) return '';
  const width = Math.min(32, Math.max(1, Math.floor(bytesPerLine) || 16));
  const lines: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += width) {
    const slice = bytes.slice(offset, offset + width);
    const hex = slice.map(hexByte).join(' ').padEnd(width * 3 - 1, ' ');
    const ascii = slice.map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.')).join('');
    lines.push(`${offset.toString(16).padStart(6, '0')}  ${hex}  |${ascii.padEnd(width, ' ')}|`);
  }
  return lines.join('\n');
}

/** Trim a space-separated hex frame to the first `maxBytes` bytes. */
export function truncateHex(hex: string, maxBytes = 16): string {
  const parts = hex.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= maxBytes) return hex.trim();
  return `${parts.slice(0, maxBytes).join(' ')} … (+${parts.length - maxBytes})`;
}

/** Most repeated frames first, then most recent. Keeps the input untouched. */
export function topRepeatedFrames(frames: readonly HidRepeatedFrame[], limit = 5): HidRepeatedFrame[] {
  if (limit <= 0) return [];
  return [...frames].sort((a, b) => b.count - a.count || b.lastAt - a.lastAt).slice(0, limit);
}

/** Distinct report ids in ascending order, for a filter dropdown. */
export function reportIdOptions(reportIds: readonly number[]): number[] {
  return [...new Set(reportIds)].sort((a, b) => a - b);
}
