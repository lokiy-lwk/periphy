// Dev-only model gallery (#gallery or #gallery=<style>): every mouse style side by side with a distinct colour per
// lighting zone, so model authors can check shapes and zones. Captured by `npm run gallery` (see src/main/index.ts).
import type { Model3D } from '../../../../shared/types';
import { DeviceModel } from '../../components/art/DeviceModel';
import { MOUSE_STYLES } from '../../components/art/models/mice';

/** One colour per zone id, so a wrong zone assignment is visible at a glance. */
export const ZONE_TEST_COLORS: Record<string, string> = {
  logo: '#ff2d55', wheel: '#30d158', underglow: '#0a84ff', left: '#ffd60a', right: '#bf5af2', dpi: '#ffffff', front: '#64d2ff', back: '#ff9f0a', side: '#ffd60a'
};

export function ModelGallery({ only }: { only?: string }) {
  const styles = (Object.keys(MOUSE_STYLES) as string[]).filter((s) => !only || s === only);
  const big = styles.length === 1;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: big ? '1fr' : 'repeat(4, minmax(0, 1fr))', gap: 12, padding: 16, background: '#07090e', minHeight: '100vh' }}>
      {styles.map((s) => {
        const shape: Model3D = { style: s, underglow: true };
        return (
          <figure key={s} style={{ margin: 0, background: '#0c0f17', border: '1px solid #171c29', borderRadius: 14, padding: 8 }} data-gallery-item={s}>
            <div style={{ height: big ? 640 : 300 }}>
              <DeviceModel kind="mouse" shape={shape} category="mouse" glow="#ff4d6d" zoneColors={ZONE_TEST_COLORS} effect="static" />
            </div>
            <figcaption style={{ color: '#eef1f8', font: '600 14px Inter, sans-serif', padding: '6px 4px' }}>{s}</figcaption>
          </figure>
        );
      })}
      {!big && (
        <figure style={{ margin: 0, color: '#a9b0c3', font: '13px Inter, sans-serif', padding: 12 }}>
          Zone colours: {Object.entries(ZONE_TEST_COLORS).map(([z, c]) => <span key={z} style={{ display: 'inline-block', marginRight: 10 }}><b style={{ color: c }}>■</b> {z}</span>)}
        </figure>
      )}
    </div>
  );
}
