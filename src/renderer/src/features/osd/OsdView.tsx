import { useEffect, useState } from 'react';
import type { OsdKind, OsdMessage } from '../../../../shared/app-features';
import { api } from '../../api';
import { Icon, type IconName } from '../../components/icons';
import { t, useLang, type MsgKey } from '../../i18n';

const ICON: Record<OsdKind, IconName> = { profile: 'layers', dpi: 'crosshair', battery: 'battery', charged: 'charging', mic: 'mic', custom: 'bolt' };

/** Rendered alone inside the transparent, click-through OSD window (route `#osd`). */
export function OsdView() {
  useLang();
  const [msg, setMsg] = useState<OsdMessage | null>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => api.on('osd:show', (m) => { setMsg(m); setShown(true); }), []);
  useEffect(() => {
    if (!msg) return;
    const h = setTimeout(() => setShown(false), msg.durationMs);
    return () => clearTimeout(h);
  }, [msg]);

  if (!msg) return null;
  const title = msg.title.startsWith('osd.') ? t(msg.title as MsgKey) : msg.title;
  const icon: IconName = msg.kind === 'mic' && msg.title === 'osd.micMuted' ? 'micOff' : ICON[msg.kind];
  return (
    <div className={`af-osd ${shown ? 'in' : ''} kind-${msg.kind}`} style={{ opacity: shown ? msg.opacity : 0 }} role="status" aria-live="polite">
      <span className="af-osd-icon"><Icon name={icon} size={22} /></span>
      <span className="af-osd-text">
        <span className="af-osd-kind">{t(`osd.kind.${msg.kind}` as MsgKey)}</span>
        <span className="af-osd-title">{title}</span>
        {msg.detail && <span className="af-osd-detail">{msg.detail}</span>}
      </span>
    </div>
  );
}
