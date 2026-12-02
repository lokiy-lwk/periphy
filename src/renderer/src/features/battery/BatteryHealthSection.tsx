import { useCallback, useEffect, useState } from 'react';
import type { AppFeaturesConfig, BatteryDeviceConfig, BatteryOverview } from '../../../../shared/app-features';
import { api } from '../../api';
import { useDialogs } from '../../components/Dialogs';
import { Badge, Callout, Section, Slider, Switch } from '../../components/ui';
import { fmtDate, fmtNumber, fmtTime, getLang, t } from '../../i18n';
import { batteryConfigPatch, effectiveBatteryConfig, estimateLabel, formatDischarge, formatMinutes } from '../../lib/battery-format';

export function BatteryHealthSection({ config, set }: {
  config: AppFeaturesConfig;
  set: (patch: Partial<AppFeaturesConfig>) => Promise<AppFeaturesConfig>;
}) {
  const dialogs = useDialogs();
  const lang = getLang();
  const [rows, setRows] = useState<BatteryOverview[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await api.invoke('battery:get'));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const save = (deviceId: string, patch: Partial<BatteryDeviceConfig>) => {
    const devices = batteryConfigPatch(config.batteryHealth.devices, deviceId, patch);
    void set({ batteryHealth: { devices } }).catch((e: Error) => {
      setError(e.message);
      dialogs.toast('err', e.message);
    });
  };

  const snooze = async (deviceId: string, minutes: number) => {
    try {
      await api.invoke('battery:snooze', deviceId, minutes * 60_000);
      dialogs.toast('ok', minutes > 0 ? t('bhealth.snoozedToast', { n: minutes }) : t('bhealth.snoozeCleared'));
    } catch (e) {
      dialogs.toast('err', (e as Error).message);
    }
  };

  return (
    <Section
      icon="battery"
      title={t('bhealth.title')}
      lead={t('bhealth.lead')}
      aside={rows ? <Badge kind="neutral">{t('bhealth.deviceCount', { n: rows.length })}</Badge> : undefined}
    >
      {error && <Callout tone="danger">{error}</Callout>}
      {!rows && !error && <p className="muted">{t('common.loading')}</p>}
      {rows && rows.length === 0 && <p className="muted">{t('bhealth.empty')}</p>}

      <div className="ui-bat-list">
        {(rows ?? []).map((row) => {
          const cfg = effectiveBatteryConfig(config.batteryHealth.devices, row.deviceId);
          const snoozed = cfg.snoozeUntil !== null && cfg.snoozeUntil > Date.now();
          const stats = row.stats;
          return (
            <article className="ui-bat" key={row.deviceId}>
              <header className="af-bat-head">
                <span className="af-bat-name">{row.name}</span>
                <span className="ui-inline">
                  {!row.connected && <Badge kind="neutral">{t('bar.offline')}</Badge>}
                  {!cfg.enabled && <Badge kind="neutral">{t('bhealth.alertsOff')}</Badge>}
                  {snoozed && <Badge kind="warn">{t('bhealth.snoozed')}</Badge>}
                </span>
              </header>

              <div className="ui-inline ui-bat-summary">
                <span className="af-bat-level num">{row.level === null ? t('bat.unknown') : `${row.level}%`}</span>
                <span className="muted">{row.charging ? t('bat.charging') : estimateLabel(stats, lang) ?? ''}</span>
              </div>

              <div className="row">
                <div className="row-text">
                  <div className="row-label"><span className="ctl-label">{t('bhealth.enable')}</span></div>
                  <p className="row-desc">{t('bhealth.enableDesc')}</p>
                </div>
                <Switch label={t('bhealth.enable')} checked={cfg.enabled} onChange={(enabled) => save(row.deviceId, { enabled })} />
              </div>

              <div className="row row-fader">
                <Slider label={t('bhealth.low')} unit="%" value={cfg.low} min={0} max={100} step={5}
                  lowLabel={t('common.off')} highLabel="100%" disabled={!cfg.enabled}
                  onCommit={(low) => save(row.deviceId, { low })} />
                <p className="row-desc">{t('bhealth.lowDesc')}</p>
              </div>
              <div className="row row-fader">
                <Slider label={t('bhealth.critical')} unit="%" value={cfg.critical} min={0} max={100} step={5}
                  lowLabel={t('common.off')} highLabel="100%" disabled={!cfg.enabled || cfg.low === 0}
                  onCommit={(critical) => save(row.deviceId, { critical })} />
                <p className="row-desc">{t('bhealth.criticalDesc')}</p>
              </div>
              <div className="row row-fader">
                <Slider label={t('bhealth.hysteresis')} unit=" pts" value={cfg.hysteresis} min={0} max={50} step={1}
                  disabled={!cfg.enabled} onCommit={(hysteresis) => save(row.deviceId, { hysteresis })} />
                <p className="row-desc">{t('bhealth.hysteresisDesc')}</p>
              </div>

              {stats ? (
                <dl className="facts ui-facts">
                  <div><dt>{t('bhealth.samples')}</dt><dd className="num">{stats.samples}</dd></div>
                  <div><dt>{t('bhealth.minMax')}</dt><dd className="num">{stats.min === null || stats.max === null ? '—' : `${stats.min}% / ${stats.max}%`}</dd></div>
                  <div><dt>{t('bhealth.average')}</dt><dd className="num">{stats.avg === null ? '—' : `${fmtNumber(stats.avg)}%`}</dd></div>
                  <div><dt>{t('bhealth.timeToEmpty')}</dt><dd className="num">{formatMinutes(stats.timeToEmptyMin, lang) ?? '—'}</dd></div>
                  <div><dt>{t('bhealth.discharge')}</dt><dd className="num">{formatDischarge(stats.dischargePerHour) ?? '—'}</dd></div>
                  <div>
                    <dt>{t('bhealth.cycles')}</dt>
                    <dd className="num" title={t('bhealth.cyclesHint')}>
                      {stats.cycles.count} <span className="muted small">({t(`bhealth.basis.${stats.cycles.basis}` as 'bhealth.basis.none')})</span>
                    </dd>
                  </div>
                  <div><dt>{t('bhealth.lastCharge')}</dt><dd className="num">{stats.lastChargeAt ? `${fmtDate(stats.lastChargeAt)} ${fmtTime(stats.lastChargeAt)}` : '—'}</dd></div>
                  <div><dt>{t('bhealth.lastFull')}</dt><dd className="num">{stats.lastFullAt ? `${fmtDate(stats.lastFullAt)} ${fmtTime(stats.lastFullAt)}` : '—'}</dd></div>
                </dl>
              ) : (
                <p className="muted small">{t('bhealth.noStats')}</p>
              )}

              <div className="ui-actions">
                <span className="field-label">{t('bhealth.snooze')}</span>
                <button type="button" className="btn small" onClick={() => void snooze(row.deviceId, 30)}>{t('bhealth.snooze30')}</button>
                <button type="button" className="btn small" onClick={() => void snooze(row.deviceId, 120)}>{t('bhealth.snooze2h')}</button>
                <button type="button" className="btn small ghost" disabled={!snoozed} onClick={() => void snooze(row.deviceId, 0)}>{t('bhealth.snoozeClear')}</button>
                {snoozed && <span className="muted small">{t('bhealth.snoozedUntil', { time: fmtTime(cfg.snoozeUntil ?? 0) })}</span>}
              </div>
            </article>
          );
        })}
      </div>
    </Section>
  );
}
