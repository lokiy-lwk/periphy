import { useEffect, useState } from 'react';
import type {
  HidCaptureResult, HidCaptureSnapshot, HidDirectionCounts, HidReportDirection
} from '../../../shared/app-features';
import { api } from '../api';
import { useDialogs } from '../components/Dialogs';
import { Icon } from '../components/icons';
import { Badge, Callout, PageHeader, Section, Select, StatePanel } from '../components/ui';
import { fmtNumber, fmtTime, t } from '../i18n';
import {
  formatBytes, formatDuration, hexDump, reportIdOptions, topRepeatedFrames, truncateHex
} from '../lib/diagnostics-format';

const DIRECTION_KEYS = ['in', 'out', 'feature'] as const;

function directionLabel(direction: HidReportDirection): string {
  return t(`capture.direction.${direction}` as 'capture.direction.in');
}

function directionSummary(counts: HidDirectionCounts): string {
  return DIRECTION_KEYS.filter((key) => counts[key] > 0)
    .map((key) => `${directionLabel(key)} ${counts[key]}`)
    .join(' · ');
}

export function DiagnosticsPage() {
  const dialogs = useDialogs();
  const [result, setResult] = useState<HidCaptureResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [maxReports, setMaxReports] = useState('5000');
  const [maxBytesKb, setMaxBytesKb] = useState('4096');
  const [direction, setDirection] = useState<'all' | HidReportDirection>('all');
  const [reportId, setReportId] = useState('all');
  const [hexLimit, setHexLimit] = useState(25);

  useEffect(() => {
    let alive = true;
    void api.invoke('capture:snapshot')
      .then((r) => { if (alive) setResult(r); })
      .catch((e: Error) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const active = result?.active ?? false;
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const timer = setInterval(() => {
      void api.invoke('capture:snapshot').then((r) => { if (alive) setResult(r); }).catch(() => { /* keep the last good picture */ });
    }, 1500);
    return () => { alive = false; clearInterval(timer); };
  }, [active]);

  const captureHasData = (result?.snapshot?.reports.length ?? 0) > 0 || (result?.snapshot?.totalBytes ?? 0) > 0;
  const confirmDiscard = () => dialogs.confirm({
    title: t('capture.discardTitle'),
    body: t('capture.discardBody'),
    confirmLabel: t('capture.discardConfirm'),
    danger: true
  });

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      const message = (e as Error).message;
      setError(message);
      dialogs.toast('err', message);
    } finally {
      setBusy(null);
    }
  };

  const start = () => void run('start', async () => {
    if (captureHasData && !(await confirmDiscard())) return;
    const reports = Number(maxReports);
    const bytes = Number(maxBytesKb) * 1024;
    setResult(await api.invoke('capture:start', {
      maxReports: Number.isFinite(reports) ? reports : undefined,
      maxBytes: Number.isFinite(bytes) ? bytes : undefined
    }));
  });
  const stop = () => void run('stop', async () => setResult(await api.invoke('capture:stop')));
  const refresh = () => void run('refresh', async () => setResult(await api.invoke('capture:snapshot')));
  const analyze = () => void run('analyze', async () => {
    const analysis = await api.invoke('capture:analyze');
    setResult((current) => (current ? { ...current, analysis } : current));
  });
  const clear = async () => {
    if (!(await dialogs.confirm({
      title: t('capture.clearTitle'),
      body: t('capture.clearBody'),
      confirmLabel: t('capture.clearConfirm'),
      danger: true
    }))) return;
    await run('clear', async () => setResult(await api.invoke('capture:clear')));
  };
  const exportCapture = () => void run('export', async () => {
    const r = await api.invoke('capture:export');
    if (r.ok) dialogs.toast('ok', t('capture.exported', { path: r.path ?? '' }));
    else if (!r.canceled) throw new Error(r.error ?? t('capture.exportFailed'));
  });
  const importCapture = () => void run('import', async () => {
    if (captureHasData && !(await confirmDiscard())) return;
    const r = await api.invoke('capture:import');
    if (r.ok && r.result) {
      setResult(r.result);
      dialogs.toast('ok', t('capture.imported'));
    } else if (!r.canceled) {
      throw new Error(r.error ?? t('capture.importFailed'));
    }
  });

  if (loading) {
    return (
      <div className="page-scroll pg">
        <div className="page-inner">
          <PageHeader icon="rec" title={t('capture.title')} lead={t('capture.lead')} />
          <StatePanel tone="loading" icon="refresh" title={t('common.loading')} />
        </div>
      </div>
    );
  }

  const snapshot: HidCaptureSnapshot | null = result?.snapshot ?? null;
  const analysis = result?.analysis ?? null;
  const reports = snapshot?.reports ?? [];
  const startedAt = snapshot?.startedAt ?? null;
  const stoppedAt = snapshot?.stoppedAt ?? null;
  const duration = startedAt === null ? null : (stoppedAt ?? Date.now()) - startedAt;
  const hasData = captureHasData;
  const reportIds = reportIdOptions(reports.map((r) => r.reportId));
  const filtered = reports.filter((r) =>
    (direction === 'all' || r.direction === direction) && (reportId === 'all' || String(r.reportId) === reportId)
  );
  const visibleReports = filtered.slice(-hexLimit).reverse();
  const repeated = analysis ? topRepeatedFrames(analysis.repeatedFrames, 10) : [];
  const byFrequency = analysis
    ? [...analysis.perReport].sort((a, b) => (b.frequencyHz ?? -1) - (a.frequencyHz ?? -1)).slice(0, 25)
    : [];

  return (
    <div className="page-scroll pg">
      <div className="page-inner">
        <PageHeader icon="rec" title={t('capture.title')} lead={t('capture.lead')} />

        <Callout tone="info" icon="lock">{t('capture.privacy')}</Callout>
        {error && <Callout tone="danger">{error}</Callout>}

        <Section
          icon="rec"
          title={t('capture.session')}
          lead={t('capture.sessionLead')}
          aside={active ? <Badge kind="ok">{t('capture.recording')}</Badge> : hasData ? <Badge kind="neutral">{t('capture.stopped')}</Badge> : <Badge kind="neutral">{t('capture.idle')}</Badge>}
        >
          <div className="ui-actions">
            <button type="button" className="btn primary" disabled={active || busy !== null} onClick={start}>
              <Icon name="rec" size={14} />{busy === 'start' ? t('capture.starting') : t('capture.start')}
            </button>
            <button type="button" className="btn" disabled={!active || busy !== null} onClick={stop}>
              <Icon name="stop" size={13} />{t('capture.stop')}
            </button>
            <button type="button" className="btn" disabled={busy !== null} onClick={refresh}>{t('capture.refresh')}</button>
            <button type="button" className="btn" disabled={busy !== null} onClick={analyze}>{t('capture.analyze')}</button>
            <button type="button" className="btn danger-outline" disabled={busy !== null || !hasData} onClick={() => void clear()}>{t('capture.clear')}</button>
            <button type="button" className="btn ghost" disabled={busy !== null || !hasData} onClick={exportCapture}>{t('capture.export')}</button>
            <button type="button" className="btn ghost" disabled={busy !== null} onClick={importCapture}>{t('capture.import')}</button>
          </div>

          <div className="ui-grid ui-grid-pad">
            <div className="ui-field">
              <label className="field-label" htmlFor="capture-max-reports">{t('capture.maxReports')}</label>
              <input id="capture-max-reports" className="af-input num" type="number" min={1} max={1_000_000} value={maxReports}
                onChange={(e) => setMaxReports(e.target.value)} disabled={active} />
              <span className="field-hint">{t('capture.maxReportsHint')}</span>
            </div>
            <div className="ui-field">
              <label className="field-label" htmlFor="capture-max-bytes">{t('capture.maxBytes')}</label>
              <input id="capture-max-bytes" className="af-input num" type="number" min={1} max={65_536} value={maxBytesKb}
                onChange={(e) => setMaxBytesKb(e.target.value)} disabled={active} />
              <span className="field-hint">{t('capture.maxBytesHint', { size: formatBytes(Number(maxBytesKb) * 1024) })}</span>
            </div>
          </div>

          <dl className="facts ui-facts">
            <div><dt>{t('capture.state')}</dt><dd>{active ? t('capture.recording') : t('capture.stopped')}</dd></div>
            <div><dt>{t('capture.startedAt')}</dt><dd className="num">{startedAt ? fmtTime(startedAt) : t('capture.never')}</dd></div>
            <div><dt>{t('capture.duration')}</dt><dd className="num">{formatDuration(duration)}</dd></div>
            <div><dt>{t('capture.reportCount')}</dt><dd className="num">{reports.length}</dd></div>
            <div><dt>{t('capture.totalBytes')}</dt><dd className="num">{formatBytes(snapshot?.totalBytes ?? 0)}</dd></div>
            <div><dt>{t('capture.dropped')}</dt><dd className="num">{snapshot?.dropped ?? 0}</dd></div>
            <div><dt>{t('capture.evicted')}</dt><dd className="num">{snapshot?.evicted ?? 0}</dd></div>
            <div><dt>{t('capture.limits')}</dt><dd className="num">{snapshot ? `${snapshot.limits.maxReports} · ${formatBytes(snapshot.limits.maxBytes)}` : '—'}</dd></div>
          </dl>

          {!hasData && <p className="muted">{t('capture.emptyBody')}</p>}
        </Section>

        {analysis && hasData && (
          <>
            <Section
              icon="wave"
              title={t('capture.analysis')}
              lead={t('capture.analysisLead')}
              aside={<Badge kind="neutral">{t('capture.reportCountValue', { n: analysis.reports })}</Badge>}
            >
              <dl className="facts ui-facts">
                <div><dt>{t('capture.devices')}</dt><dd className="num">{analysis.devices.length}</dd></div>
                <div><dt>{t('capture.reportIds')}</dt><dd className="num">{analysis.reportIds.length}</dd></div>
                <div><dt>{t('capture.lengths')}</dt><dd className="num">{analysis.lengths.length}</dd></div>
                <div><dt>{t('capture.directions')}</dt><dd>{directionSummary(analysis.directions)}</dd></div>
                <div><dt>{t('capture.duration')}</dt><dd className="num">{formatDuration(analysis.durationMs)}</dd></div>
                <div><dt>{t('capture.totalBytes')}</dt><dd className="num">{formatBytes(analysis.bytes)}</dd></div>
              </dl>

              <h3 className="sub-head">{t('capture.devices')}</h3>
              {analysis.devices.length === 0 ? <p className="muted small">{t('capture.none')}</p> : (
                <div className="ui-table-scroll">
                  <table className="mini">
                    <thead><tr><th>{t('capture.colDevice')}</th><th>{t('capture.colReports')}</th><th>{t('capture.colBytes')}</th><th>{t('capture.colDirections')}</th><th>{t('capture.colLengths')}</th></tr></thead>
                    <tbody>
                      {analysis.devices.map((d) => (
                        <tr key={d.key}>
                          <td>{d.name}</td>
                          <td className="num">{d.reports}</td>
                          <td className="num">{formatBytes(d.bytes)}</td>
                          <td>{directionSummary(d.directions)}</td>
                          <td className="mono">{d.lengths.map((l) => `${l.length}×${l.count}`).join(', ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <h3 className="sub-head">{t('capture.reportIds')}</h3>
              {analysis.reportIds.length === 0 ? <p className="muted small">{t('capture.none')}</p> : (
                <div className="ui-table-scroll">
                  <table className="mini">
                    <thead><tr><th>{t('capture.colDirection')}</th><th>{t('capture.colReportId')}</th><th>{t('capture.colReports')}</th><th>{t('capture.colBytes')}</th><th>{t('capture.colLengths')}</th><th>{t('capture.colDevices')}</th></tr></thead>
                    <tbody>
                      {analysis.reportIds.map((r) => (
                        <tr key={`${r.direction}-${r.reportId}`}>
                          <td>{directionLabel(r.direction)}</td>
                          <td className="num">0x{r.reportId.toString(16).toUpperCase().padStart(2, '0')}</td>
                          <td className="num">{r.count}</td>
                          <td className="num">{formatBytes(r.bytes)}</td>
                          <td className="mono">{r.lengths.join(', ')}</td>
                          <td>{r.devices.length}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <h3 className="sub-head">{t('capture.lengths')}</h3>
              {analysis.lengths.length === 0 ? <p className="muted small">{t('capture.none')}</p> : (
                <div className="ui-table-scroll">
                  <table className="mini">
                    <thead><tr><th>{t('capture.colLength')}</th><th>{t('capture.colReports')}</th><th>{t('capture.colBytes')}</th><th>{t('capture.colDirections')}</th><th>{t('capture.colReportId')}</th></tr></thead>
                    <tbody>
                      {analysis.lengths.map((l) => (
                        <tr key={l.length}>
                          <td className="num">{l.length}</td>
                          <td className="num">{l.count}</td>
                          <td className="num">{formatBytes(l.bytes)}</td>
                          <td>{l.directions.map(directionLabel).join(' · ')}</td>
                          <td className="mono">{l.reportIds.map((id) => `0x${id.toString(16).toUpperCase().padStart(2, '0')}`).join(', ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <h3 className="sub-head">{t('capture.byFrequency')}</h3>
              {byFrequency.length === 0 ? <p className="muted small">{t('capture.none')}</p> : (
                <div className="ui-table-scroll">
                  <table className="mini">
                    <thead><tr><th>{t('capture.colDevice')}</th><th>{t('capture.colDirection')}</th><th>{t('capture.colReportId')}</th><th>{t('capture.colLength')}</th><th>{t('capture.colFrequency')}</th><th>{t('capture.colInterval')}</th><th>{t('capture.colReports')}</th></tr></thead>
                    <tbody>
                      {byFrequency.map((r) => (
                        <tr key={`${r.deviceKey}-${r.direction}-${r.reportId}-${r.length}`}>
                          <td>{r.deviceName}</td>
                          <td>{directionLabel(r.direction)}</td>
                          <td className="num">0x{r.reportId.toString(16).toUpperCase().padStart(2, '0')}</td>
                          <td className="num">{r.length}</td>
                          <td className="num">{r.frequencyHz === null ? '—' : `${fmtNumber(r.frequencyHz)} Hz`}</td>
                          <td className="num">{formatDuration(r.interval.meanMs)}</td>
                          <td className="num">{r.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <h3 className="sub-head">{t('capture.repeatedTitle')}</h3>
              {repeated.length === 0 ? <p className="muted small">{t('capture.repeatedEmpty')}</p> : (
                <div className="ui-table-scroll">
                  <table className="mini">
                    <thead><tr><th>{t('capture.colDirection')}</th><th>{t('capture.colReportId')}</th><th>{t('capture.colLength')}</th><th>{t('capture.colRepeats')}</th><th>{t('capture.colHex')}</th></tr></thead>
                    <tbody>
                      {repeated.map((f) => (
                        <tr key={`${f.deviceKey}-${f.direction}-${f.reportId}-${f.length}-${f.hex}`}>
                          <td>{directionLabel(f.direction)}</td>
                          <td className="num">0x{f.reportId.toString(16).toUpperCase().padStart(2, '0')}</td>
                          <td className="num">{f.length}</td>
                          <td className="num">{f.count}</td>
                          <td className="mono">{truncateHex(f.hex, 16)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <h3 className="sub-head">{t('capture.pairsTitle')}</h3>
              {analysis.pairs.length === 0 ? <p className="muted small">{t('capture.pairsEmpty')}</p> : (
                <div className="ui-table-scroll">
                  <table className="mini">
                    <thead><tr><th>{t('capture.colReportId')}</th><th>{t('capture.colRequests')}</th><th>{t('capture.colReplies')}</th><th>{t('capture.colMatched')}</th><th>{t('capture.colLatency')}</th><th>{t('capture.colRequestHex')}</th><th>{t('capture.colReplyHex')}</th></tr></thead>
                    <tbody>
                      {analysis.pairs.slice(0, 20).map((p) => (
                        <tr key={`${p.deviceKey}-${p.reportId}`}>
                          <td className="num">0x{p.reportId.toString(16).toUpperCase().padStart(2, '0')}</td>
                          <td className="num">{p.requests}</td>
                          <td className="num">{p.replies}</td>
                          <td className="num">{p.matched}</td>
                          <td className="num">{formatDuration(p.latency.meanMs)}</td>
                          <td className="mono">{p.exampleRequestHex ? truncateHex(p.exampleRequestHex, 10) : '—'}</td>
                          <td className="mono">{p.exampleReplyHex ? truncateHex(p.exampleReplyHex, 10) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Section>

            <Section icon="monitor" title={t('capture.hexTitle')} lead={t('capture.hexLead')}>
              <div className="ui-inline ui-filter-row">
                <Select
                  label={t('capture.filterDirection')}
                  value={direction}
                  options={[
                    { value: 'all' as const, label: t('capture.allDirections') },
                    ...DIRECTION_KEYS.map((key) => ({ value: key, label: directionLabel(key) }))
                  ]}
                  onChange={setDirection}
                />
                <Select
                  label={t('capture.filterReport')}
                  value={reportId}
                  options={[
                    { value: 'all', label: t('capture.allReports') },
                    ...reportIds.map((id) => ({ value: String(id), label: `0x${id.toString(16).toUpperCase().padStart(2, '0')}` }))
                  ]}
                  onChange={setReportId}
                />
                <Select
                  label={t('capture.hexCount')}
                  value={hexLimit}
                  options={[10, 25, 50, 100, 250].map((n) => ({ value: n, label: String(n) }))}
                  onChange={setHexLimit}
                />
                <span className="muted small">{t('capture.hexMatches', { n: filtered.length })}</span>
              </div>

              {visibleReports.length === 0
                ? <p className="muted small">{t('capture.hexEmpty')}</p>
                : (
                  <div className="ui-hex-list">
                    {visibleReports.map((r, i) => (
                      <div className="ui-hex-frame" key={`${r.at}-${r.deviceKey}-${r.direction}-${r.reportId}-${i}`}>
                        <div className="ui-hex-head">
                          <Badge kind="neutral">{directionLabel(r.direction)}</Badge>
                          <span className="mono">ID 0x{r.reportId.toString(16).toUpperCase().padStart(2, '0')}</span>
                          <span className="muted small">{r.length} B</span>
                          <span className="muted small num">{fmtTime(r.at)}</span>
                          <span className="muted small">{r.deviceName}</span>
                        </div>
                        <pre className="ui-hex mono">{hexDump(r.bytes)}</pre>
                      </div>
                    ))}
                  </div>
                )}
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
