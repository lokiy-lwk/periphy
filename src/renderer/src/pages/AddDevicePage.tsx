// "Add a device": list every connected USB product and export a read-only report that an AI
// assistant (pull request) or a maintainer (GitHub issue) can turn into a device pack.
import { useEffect, useState } from 'react';
import type { DeviceReportResult, LocalPacksInfo, UsbDeviceBrief } from '../../../shared/types';
import { api } from '../api';
import { useDialogs } from '../components/Dialogs';
import { copyText } from '../lib/clipboard';
import { Callout, PageHeader } from '../components/ui';
import { Icon } from '../components/icons';
import { t } from '../i18n';

const hex = (n: number) => n.toString(16).padStart(4, '0').toUpperCase();

export function AddDevicePage({ onOpenSettings }: { onOpenSettings?: (section?: 'experimental') => void }) {
  const dialogs = useDialogs();
  const [list, setList] = useState<UsbDeviceBrief[] | null>(null);
  const [usbError, setUsbError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<Record<string, DeviceReportResult>>({});
  const [showAll, setShowAll] = useState(false);

  const [local, setLocal] = useState<LocalPacksInfo | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const load = () => {
    setList(null);
    setUsbError(null);
    void api.invoke('diag:usbDevices').then(setList).catch((e: Error) => { setList([]); setUsbError(e.message); });
  };
  useEffect(load, []);
  useEffect(() => {
    void api.invoke('packs:local').then((v) => { setLocal(v); setLocalError(null); }).catch((e: Error) => setLocalError(e.message));
  }, []);
  const reload = async () => {
    setReloading(true);
    try { setLocal(await api.invoke('packs:reload')); setLocalError(null); load(); dialogs.toast('ok', t('add.reloaded')); }
    catch (e) { setLocalError((e as Error).message); }
    finally { setReloading(false); }
  };

  const exportOne = async (d: UsbDeviceBrief) => {
    const k = `${d.vendorId}:${d.productId}`;
    setBusy(k);
    try {
      const r = await api.invoke('diag:exportReport', d.vendorId, d.productId);
      setDone((cur) => ({ ...cur, [k]: r }));
      const copied = await copyText(r.markdown);
      dialogs.toast(copied ? 'ok' : 'err', t(copied ? 'add.exported' : 'add.copyFailed'));
    } catch (e) {
      dialogs.toast('err', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // Keyboards/mice/hubs from every vendor show up; vendor-defined pages (0xFFxx) are the interesting ones.
  const interesting = (d: UsbDeviceBrief) => d.usagePages.some((p) => p.startsWith('0xff')) || d.usagePages.includes('0x000c') || d.supported;
  const shown = (list ?? []).filter((d) => showAll || interesting(d));

  return (
    <div className="page-scroll pg add-page" data-shot="scroll">
      <div className="page-inner">
        <PageHeader icon="plus" title={t('add.title')} lead={t('add.lead')} />

        <ol className="add-steps">
          <li><span className="step-n">1</span><div><b>{t('add.step1')}</b><p>{t('add.step1d')}</p></div></li>
          <li><span className="step-n">2</span><div><b>{t('add.step2')}</b><p>{t('add.step2d')}</p></div></li>
          <li><span className="step-n">3</span><div><b>{t('add.step3')}</b><p>{t('add.step3d')}</p></div></li>
        </ol>

        <div className="add-list-head">
          <h2>{t('add.connected')}</h2>
          <label className="add-all"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> {t('add.showAll')}</label>
          <button type="button" className="btn ghost small" onClick={load}><Icon name="refresh" size={14} />{t('add.rescan')}</button>
        </div>

        {list === null && <p className="muted">{t('add.scanning')}</p>}
        {usbError && <Callout tone="danger">{usbError}</Callout>}
        <ul className="usb-list">
          {shown.map((d) => {
            const k = `${d.vendorId}:${d.productId}`;
            const r = done[k];
            return (
              <li key={k} className={`usb-row ${d.supported ? 'is-supported' : ''}`}>
                <span className="usb-icon"><Icon name="usb" size={20} /></span>
                <div className="usb-text">
                  <span className="usb-name">{d.manufacturer || t('add.unknownVendor')} {d.product}</span>
                  <span className="usb-meta num">{hex(d.vendorId)}:{hex(d.productId)} · {t('add.interfaces', { n: d.interfaces })} · {d.usagePages.join(' ')}</span>
                </div>
                {d.supported && <span className="chip chip-sim"><Icon name="check" size={12} /> {t('add.supported')}</span>}
                <div className="usb-actions">
                  {r && (
                    <>
                      <button type="button" className="btn ghost small" onClick={() => void api.invoke('diag:openReport', r.dir)}>
                        <Icon name="folder" size={14} />{t('add.openFolder')}
                      </button>
                      <button type="button" className="btn ghost small" onClick={() => void api.invoke('app:openExternal', r.issueUrl)}>
                        <Icon name="link" size={14} />{t('add.openIssue')}
                      </button>
                    </>
                  )}
                  <button type="button" className="btn primary small" disabled={busy === k} onClick={() => void exportOne(d)}>
                    <Icon name="sparkles" size={14} />{busy === k ? t('add.exporting') : r ? t('add.exportAgain') : t('add.export')}
                  </button>
                </div>
                {r && <p className="usb-done"><Icon name="check" size={13} /> {t('add.savedTo')} <code>{r.dir}</code></p>}
              </li>
            );
          })}
          {list !== null && shown.length === 0 && <li className="muted">{t('add.none')}</li>}
        </ul>

        <p className="add-safe"><Icon name="lock" size={14} /> {t('add.safe')}</p>

        <section className="add-test" aria-labelledby="add-test-title">
          <div className="add-list-head">
            <h2 id="add-test-title">{t('add.testTitle')}</h2>
            <button type="button" className="btn ghost small" onClick={() => void api.invoke('packs:openFolder')}><Icon name="folder" size={14} />{t('add.openPacks')}</button>
            <button type="button" className="btn ghost small" disabled={reloading} onClick={() => void reload()}><Icon name="refresh" size={14} />{t('add.reload')}</button>
          </div>
          <p className="muted add-test-lead">{t('add.testLead')}</p>
          {localError && <Callout tone="danger">{localError}</Callout>}
          {local && <p className="add-test-path"><code>{local.dir}</code></p>}
          <ul className="pack-list">
            {local?.packs.map((p) => (
              <li key={p.dir} className={`pack-row is-${p.status}`}>
                <Icon name={p.status === 'loaded' ? 'check' : 'warn'} size={16} />
                <div className="pack-text">
                  <span className="pack-name">{p.name || p.id}{p.usb.length > 0 && <span className="num pack-usb"> · {p.usb.join(', ')}</span>}</span>
                  <span className="pack-status">
                    {p.status === 'loaded' ? t('add.packLoaded') : p.status === 'scripts-off' ? t('add.packScriptsOff') : t('add.packRejected', { reason: p.reason ?? '' })}
                  </span>
                  {p.warnings.map((w) => <span key={w} className="pack-warn">{w}</span>)}
                </div>
                {p.status === 'scripts-off' && onOpenSettings && <button type="button" className="btn small" onClick={() => onOpenSettings('experimental')}>{t('add.openSettings')}</button>}
              </li>
            ))}
            {local && local.packs.length === 0 && <li className="muted">{t('add.noPacks')}</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
