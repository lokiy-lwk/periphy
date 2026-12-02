import { useEffect, useState } from 'react';
import type { DeviceEvent, DeviceSummary, HidDiagnostics } from '../../../shared/types';
import { api } from '../api';
import { useDialogs } from './Dialogs';
import { Icon } from './icons';
import { copyText } from '../lib/clipboard';
import { t, useLang } from '../i18n';

export function DiagnosticsPanel({ device }: { device: DeviceSummary }) {
  useLang();
  const dialogs = useDialogs();
  const [open, setOpen] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [diag, setDiag] = useState<HidDiagnostics | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => api.on('device:event', (e: DeviceEvent) => {
    if (e.deviceId !== device.id || e.type === 'status') return;
    const p = e.payload as { message?: string; data?: string[] };
    const line = `${new Date(e.at).toLocaleTimeString()} ${e.type}: ${p.message ?? JSON.stringify(p)}`;
    const extra = Array.isArray(p.data) ? p.data.map((h) => `    ${h.slice(0, 96)}`) : [];
    setLog((l) => [...l, line, ...extra].slice(-200));
  }), [device.id]);

  return (
    <section className={`diag-card ${open ? 'open' : ''}`}>
      <h2 className="collapse-head">
        <button className="collapse" onClick={() => setOpen(!open)} aria-expanded={open}>
          <Icon name="chevronRight" size={14} className="collapse-caret" />
          <span>{t('diag.title')}</span>
          <span className="collapse-meta">{t('diag.meta')}</span>
        </button>
      </h2>
      {open && (
        <div className="diag">
          <p className="muted small">{t('diag.driver')} <code>{device.driverId}</code> · {t('diag.protocol')} <code>{device.protocolSource}</code></p>
          <div className="diag-actions">
            <button className="btn" disabled={loading} onClick={async () => {
              setLoading(true);
              setDiag(await api.invoke('diag:hid', device.vendorId, device.productId));
              setLoading(false);
            }}>{loading ? t('diag.reading') : t('diag.read')}</button>
            {diag && <button className="btn ghost" onClick={async () => {
              const copied = await copyText(JSON.stringify(diag, null, 2));
              dialogs.toast(copied ? 'ok' : 'err', t(copied ? 'common.copied' : 'common.copyFailed'));
            }}>{t('diag.copyJson')}</button>}
          </div>
          <p className="muted small">{t('diag.explain')}</p>
          {diag && (
            <div className="diag-out">
              {diag.interfaces.length === 0 && <p className="muted">{device.mock ? t('diag.noneSim') : t('diag.none')}</p>}
              {diag.interfaces.map((i) => (
                <div key={i.path} className="diag-iface">
                  <div><b>MI_{String(i.interface).padStart(2, '0')}</b> {t('diag.usagePage')} <code>{i.usagePage}</code> {t('diag.usage')} <code>{i.usage}</code> {i.productString && <span className="muted">· {i.productString}</span>}</div>
                  <div className="muted small mono">{i.path}</div>
                  {i.error && <div className="err small">{i.error}</div>}
                  {i.reportLengths && <div className="small">{t('diag.reportBytes', { i: i.reportLengths.input, o: i.reportLengths.output, f: i.reportLengths.feature, ids: i.reportIds?.join(', ') ?? '' })}</div>}
                  {i.collections && i.collections.length > 0 && (
                    <div className="small">{t('diag.collections', { list: i.collections.map((c) => `${c.type} ${c.usagePage}/${c.usage}`).join(' → ') })}</div>
                  )}
                  {i.fields && i.fields.length > 0 && (
                    <table className="mini">
                      <thead><tr><th>{t('diag.colReport')}</th><th>{t('diag.colId')}</th><th>{t('diag.colKind')}</th><th>{t('diag.colUsagePage')}</th><th>{t('diag.colUsage')}</th><th>{t('diag.colBits')}</th><th>{t('diag.colLogical')}</th></tr></thead>
                      <tbody>{i.fields.map((f, n) => (
                        <tr key={n}><td>{f.report}</td><td>{f.reportId}</td><td>{f.field}</td><td>{f.usagePage}</td><td>{f.usage}</td><td>{f.bitSize}×{f.reportCount}</td><td>{f.logicalMin}..{f.logicalMax}</td></tr>
                      ))}</tbody>
                    </table>
                  )}
                </div>
              ))}
            </div>
          )}
          <h3>{t('diag.eventLog')}</h3>
          <pre className="log" tabIndex={0} role="log" aria-label={t('diag.eventLog')}>{log.length ? log.join('\n') : t('diag.noEvents')}</pre>
        </div>
      )}
    </section>
  );
}
