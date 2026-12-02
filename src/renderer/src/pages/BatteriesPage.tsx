import { useEffect, useState } from 'react';
import type { BatteryOverview } from '../../../shared/app-features';
import type { DeviceSummary } from '../../../shared/types';
import { api } from '../api';
import { useDialogs } from '../components/Dialogs';
import { Icon } from '../components/icons';
import { Badge, PageHeader, Section, Slider, StatePanel } from '../components/ui';
import { useFeatures } from '../features/useFeatures';
import { BatterySpark } from '../features/battery/BatterySpark';
import { getLang, fmtTime, t } from '../i18n';
import { batteryConfigPatch, effectiveBatteryConfig, estimateLabel } from '../lib/battery-format';

export function BatteriesPage({ devices }: { devices: DeviceSummary[] }) {
  const dialogs = useDialogs();
  const { set, config } = useFeatures();
  const [rows, setRows] = useState<BatteryOverview[] | null>(null);
  // Refresh when the device list changes (the main process records history on the same event).
  useEffect(() => { void api.invoke('battery:get').then(setRows); }, [devices]);
  useEffect(() => {
    const h = setInterval(() => void api.invoke('battery:get').then(setRows), 30000);
    return () => clearInterval(h);
  }, []);

  const setThreshold = (id: string, v: number) => {
    if (!config) return;
    setRows((r) => (r ?? []).map((x) => (x.deviceId === id ? { ...x, threshold: v } : x)));
    const devices = batteryConfigPatch(config.batteryHealth.devices, id, { low: v });
    void set({ batteryHealth: { devices } });
  };

  const snooze = async (id: string, minutes: number) => {
    try {
      await api.invoke('battery:snooze', id, minutes * 60_000);
      dialogs.toast('ok', minutes > 0 ? t('bat.snoozedToast', { n: minutes }) : t('bhealth.snoozeCleared'));
    } catch (e) {
      dialogs.toast('err', (e as Error).message);
    }
  };

  return (
    <div className="page-scroll pg">
      <div className="page-inner">
        <PageHeader icon="battery" title={t('bat.title')} lead={t('bat.lead')} />
        {rows === null && <StatePanel tone="loading" icon="refresh" title={t('common.loading')} />}
        {rows?.length === 0 && <StatePanel icon="battery" title={t('bat.empty')} body={t('bat.aboutBody')} />}
        <div className="af-bat-grid">
          {(rows ?? []).map((r) => {
            const cfg = effectiveBatteryConfig(config?.batteryHealth.devices, r.deviceId);
            const snoozed = cfg.snoozeUntil !== null && cfg.snoozeUntil > Date.now();
            const low = r.level !== null && cfg.low > 0 && r.level <= cfg.low && !r.charging;
            const estimate = estimateLabel(r.stats, getLang());
            return (
              <article key={r.deviceId} className={`af-bat ${low ? 'low' : ''} ${r.connected ? '' : 'off'}`}>
                <header className="af-bat-head">
                  <span className="af-bat-name">{r.name}</span>
                  {!r.connected ? <Badge kind="neutral">{t('bar.offline')}</Badge> : low ? <Badge kind="warn">{t('bat.low')}</Badge> : r.charging ? <Badge kind="ok">{t('bat.charging')}</Badge> : null}
                </header>
                <div className="af-bat-level num">
                  <Icon name={r.charging ? 'charging' : 'battery'} size={22} />
                  <span>{r.level === null ? t('bat.unknown') : `${r.level}%`}</span>
                </div>
                <div className="af-bat-meter" aria-hidden="true"><span style={{ width: `${r.level ?? 0}%` }} /></div>
                <BatterySpark points={r.history} threshold={cfg.low} />
                <p className="row-desc">{r.history.length ? t('bat.lastPoint', { time: fmtTime(r.history[r.history.length - 1].t) }) : t('bat.noHistory')}</p>
                {estimate && <p className="row-desc num">{t('bat.timeToEmpty', { v: estimate })}</p>}
                {snoozed && <p className="row-desc">{t('bat.snoozedUntil', { time: fmtTime(cfg.snoozeUntil ?? 0) })}</p>}
                <div className="af-actions">
                  <button type="button" className="btn small" onClick={() => void snooze(r.deviceId, 30)}>{t('bat.snooze30')}</button>
                  <button type="button" className="btn small" onClick={() => void snooze(r.deviceId, 120)}>{t('bat.snooze2h')}</button>
                  {snoozed && <button type="button" className="btn small ghost" onClick={() => void snooze(r.deviceId, 0)}>{t('bat.snoozeClear')}</button>}
                </div>
                <Slider label={t('bat.threshold')} unit="%" value={cfg.low} min={0} max={100} step={5} lowLabel={t('common.off')} highLabel="100%" disabled={!config} onCommit={(v) => setThreshold(r.deviceId, v)} />
              </article>
            );
          })}
        </div>
        <Section title={t('bat.about')}><p className="row-desc">{t('bat.aboutBody')}</p></Section>
      </div>
    </div>
  );
}
