import type { BatteryPoint } from '../../../../shared/app-features';
import { t } from '../../i18n';

const W = 240;
const H = 56;

/** 24 h battery history as a small step line. x = time over the last 24 h, y = 0..100 %. */
export function BatterySpark({ points, threshold, now = Date.now() }: { points: BatteryPoint[]; threshold: number; now?: number }) {
  const span = 24 * 3600 * 1000;
  const x = (tm: number) => Math.max(0, Math.min(W, ((tm - (now - span)) / span) * W));
  const y = (v: number) => H - (Math.max(0, Math.min(100, v)) / 100) * H;
  let d = '';
  points.forEach((p, i) => { d += i === 0 ? `M${x(p.t).toFixed(1)},${y(p.level).toFixed(1)}` : `H${x(p.t).toFixed(1)}V${y(p.level).toFixed(1)}`; });
  if (points.length) d += `H${W}`;
  return (
    <svg className="af-spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t('bat.chartLabel')} preserveAspectRatio="none">
      {threshold > 0 && <line x1="0" x2={W} y1={y(threshold)} y2={y(threshold)} className="af-spark-th" />}
      {d ? <path d={d} className="af-spark-line" fill="none" /> : null}
    </svg>
  );
}
