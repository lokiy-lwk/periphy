// Device library: browse the bundled catalogue, fetch a community catalogue and
// install/update/remove device packs. All work happens in the main process; this
// page only renders the view and asks for explicit confirmation before anything
// that downloads or removes files.
import { useEffect, useMemo, useState } from 'react';
import type { CatalogEntry, CatalogExportResult, CatalogView, PackSupport } from '../../../../shared/catalog';
import type { DeviceCategory } from '../../../../shared/types';
import { api } from '../../api';
import { useDialogs } from '../../components/Dialogs';
import { Icon } from '../../components/icons';
import { Badge, Callout, PageHeader, Section, StatePanel } from '../../components/ui';
import { copyText } from '../../lib/clipboard';
import { fmtDate, t } from '../../i18n';
import './catalog.css';

const SUPPORT_KIND: Record<PackSupport, 'ok' | 'exp' | 'neutral'> = { verified: 'ok', experimental: 'exp', basic: 'neutral' };

export function DeviceLibraryPage() {
  const dialogs = useDialogs();
  const [view, setView] = useState<CatalogView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [query, setQuery] = useState('');
  const [vendor, setVendor] = useState('');
  const [category, setCategory] = useState('');
  const [support, setSupport] = useState('');
  const [published, setPublished] = useState<CatalogExportResult | null>(null);

  useEffect(() => {
    let live = true;
    const run = async () => {
      try {
        const initial = await api.invoke('catalog:list');
        if (!live) return;
        setView(initial);
        setUrl(initial.url);
        if (initial.url) {
          const refreshed = await api.invoke('catalog:refresh');
          if (live) setView(refreshed);
        }
      } catch (e) {
        if (live) setError((e as Error).message);
      } finally {
        if (live) setLoading(false);
      }
    };
    void run();
    return () => { live = false; };
  }, []);

  const refresh = async (nextUrl?: string) => {
    setBusy('refresh');
    setError(null);
    try {
      const v = await api.invoke('catalog:refresh', nextUrl);
      setView(v);
      setUrl(v.url);
      if (v.remoteError) dialogs.toast('warn', t('lib.remoteError', { error: v.remoteError }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const install = async (entry: CatalogEntry, allowScripts: boolean) => {
    let allow = allowScripts;
    if (entry.script && !allow) {
      const ok = await dialogs.confirm({
        title: t('lib.scriptConfirmTitle'),
        body: t('lib.scriptConfirmBody'),
        confirmLabel: t('lib.scriptConfirm'),
        danger: true
      });
      if (!ok) return;
      allow = true;
    }
    setBusy(entry.pack.path);
    setError(null);
    try {
      const action = entry.updateAvailable ? 'catalog:update' : 'catalog:install';
      const result = await api.invoke(action, entry.pack.path, allow);
      if (!result.ok) { setError(result.error ?? t('lib.failed')); return; }
      if (result.view) setView(result.view);
      dialogs.toast('ok', t(entry.updateAvailable ? 'lib.updateOk' : 'lib.installOk', { name: entry.pack.name }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const uninstall = async (entry: CatalogEntry) => {
    const ok = await dialogs.confirm({
      title: t('lib.uninstallTitle', { name: entry.pack.name }),
      body: t('lib.uninstallBody'),
      confirmLabel: t('lib.uninstall'),
      danger: true
    });
    if (!ok) return;
    setBusy(entry.pack.path);
    setError(null);
    try {
      const result = await api.invoke('catalog:uninstall', entry.pack.path);
      if (!result.ok) { setError(result.error ?? t('lib.failed')); return; }
      if (result.view) setView(result.view);
      dialogs.toast('ok', t('lib.uninstallOk', { name: entry.pack.name }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const exportPack = async (packPath: string, name: string, publish: boolean) => {
    setBusy(`${publish ? 'publish' : 'export'}:${packPath}`);
    setError(null);
    try {
      const result = await api.invoke(publish ? 'catalog:publish' : 'catalog:export', packPath);
      if (!result.ok) { setError(result.error ?? t('lib.failed')); return; }
      if (publish) setPublished(result);
      dialogs.toast('ok', t(publish ? 'lib.publishOk' : 'lib.exportOk', { name }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const copyDescription = async () => {
    if (!published?.description) return;
    const copied = await copyText(published.description);
    dialogs.toast(copied ? 'ok' : 'err', t(copied ? 'lib.copied' : 'lib.copyFailed'));
  };

  const entries = view?.entries ?? [];
  const vendors = useMemo(() => [...new Set(entries.map((e) => e.pack.vendor))].sort((a, b) => a.localeCompare(b)), [entries]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((e) => {
      const p = e.pack;
      if (vendor && p.vendor !== vendor) return false;
      if (category && p.category !== category) return false;
      if (support && p.support !== support) return false;
      if (!q) return true;
      const haystack = `${p.name} ${p.vendor} ${p.id} ${p.path} ${p.usb.map((u) => `${u.vendorId}:${u.productId}`).join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [entries, query, vendor, category, support]);

  const filtersActive = !!query || !!vendor || !!category || !!support;

  return (
    <div className="page-scroll pg">
      <div className="page-inner">
        <PageHeader icon="download" title={t('lib.title')} lead={t('lib.lead')} />

        {error && <Callout tone="danger">{error}</Callout>}

        <Section
          title={t('lib.sourceTitle')}
          lead={t('lib.sourceLead')}
          icon="link"
          aside={(
            <button type="button" className="btn small ghost" onClick={() => void refresh()} disabled={busy !== null}>
              <Icon name="refresh" size={14} />{busy === 'refresh' ? t('lib.fetching') : t('lib.refresh')}
            </button>
          )}
        >
          <div className="lib-url">
            <label className="field-label" htmlFor="lib-url">{t('lib.urlLabel')}</label>
            <div className="lib-url-row">
              <input
                id="lib-url"
                className="text-input"
                type="url"
                inputMode="url"
                spellCheck={false}
                placeholder="https://raw.githubusercontent.com/<owner>/<repo>/main/devices/catalog.json"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void refresh(url); }}
              />
              <button type="button" className="btn" onClick={() => void refresh(url)} disabled={busy !== null}>
                <Icon name="refresh" size={14} />{t('lib.saveRefresh')}
              </button>
            </div>
            <p className="field-hint">{t('lib.urlHelp')}</p>
          </div>
          <dl className="facts">
            <div><dt>{t('lib.bundledCatalog')}</dt><dd>{view?.bundledGeneratedAt ? fmtDate(Date.parse(view.bundledGeneratedAt)) : '—'}</dd></div>
            <div><dt>{t('lib.remoteCatalog')}</dt><dd>{view?.remoteGeneratedAt ? fmtDate(Date.parse(view.remoteGeneratedAt)) : t('lib.noneLoaded')}</dd></div>
            <div><dt>{t('lib.userDir')}</dt><dd className="mono path">{view?.userDir ?? '—'}</dd></div>
          </dl>
          {view?.remoteError && <Callout tone="warn">{t('lib.remoteError', { error: view.remoteError })}</Callout>}
        </Section>

        <Section title={t('lib.packsTitle')} lead={t('lib.packsLead', { n: shown.length, total: entries.length })}>
          <div className="lib-filters">
            <label className="lib-search">
              <Icon name="search" size={15} />
              <input
                type="search"
                value={query}
                placeholder={t('lib.search')}
                aria-label={t('lib.search')}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <select className="text-input lib-select" value={vendor} aria-label={t('lib.vendor')} onChange={(e) => setVendor(e.target.value)}>
              <option value="">{t('lib.allVendors')}</option>
              {vendors.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
            <select className="text-input lib-select" value={category} aria-label={t('lib.category')} onChange={(e) => setCategory(e.target.value)}>
              <option value="">{t('lib.allCategories')}</option>
              {(['headset', 'mouse', 'keyboard', 'microphone', 'controller', 'lighting'] as DeviceCategory[]).map((c) => (
                <option key={c} value={c}>{t(`cat.${c}`)}</option>
              ))}
            </select>
            <select className="text-input lib-select" value={support} aria-label={t('lib.support')} onChange={(e) => setSupport(e.target.value)}>
              <option value="">{t('lib.allSupport')}</option>
              <option value="verified">{t('lib.verified')}</option>
              <option value="experimental">{t('lib.experimental')}</option>
              <option value="basic">{t('lib.basic')}</option>
            </select>
            {filtersActive && (
              <button type="button" className="btn small ghost" onClick={() => { setQuery(''); setVendor(''); setCategory(''); setSupport(''); }}>
                {t('lib.clearFilters')}
              </button>
            )}
          </div>

          {loading && <StatePanel tone="loading" icon="refresh" title={t('lib.loading')} />}
          {!loading && shown.length === 0 && (
            <StatePanel icon="search" title={t('lib.empty')}
              body={filtersActive ? t('lib.clearFilters') : undefined}
              actions={filtersActive ? <button type="button" className="btn" onClick={() => { setQuery(''); setVendor(''); setCategory(''); setSupport(''); }}>{t('lib.clearFilters')}</button> : undefined} />
          )}
          <ul className="lib-list">
            {shown.map((entry) => {
              const p = entry.pack;
              const remote = entry.source === 'remote';
              const working = busy === p.path;
              return (
                <li key={`${entry.source}:${p.path}`} className="lib-pack">
                  <div className="lib-pack-main">
                    <div className="lib-pack-title">
                      <b>{p.name}</b>
                      <span className="muted">{p.vendor}</span>
                      <span className="lib-path mono">{p.path}</span>
                    </div>
                    <div className="lib-pack-meta num">{p.usb.map((u) => `${u.vendorId}:${u.productId}`).join(' · ')}</div>
                    <div className="lib-pack-badges">
                      <Badge kind={SUPPORT_KIND[p.support]}>{t(`lib.${p.support}`)}</Badge>
                      {entry.installed && <Badge kind="ok">{entry.installed === 'user' ? t('lib.installedUser') : t('lib.installedBundled')}</Badge>}
                      {entry.updateAvailable && <Badge kind="warn">{t('lib.updateAvailable')}</Badge>}
                      {entry.script && <Badge kind="exp" title={t('lib.scriptHint')}>{t('lib.script')}</Badge>}
                      {p.tested > 0 && <Badge kind="neutral">{t('lib.tested', { n: p.tested })}</Badge>}
                      {!remote && <Badge kind="neutral">{t('lib.bundledSource')}</Badge>}
                    </div>
                  </div>
                  <div className="lib-pack-actions">
                    {remote && !entry.installed && (
                      <button type="button" className="btn small primary" disabled={working} onClick={() => void install(entry, false)}>
                        <Icon name="download" size={14} />{t('lib.install')}
                      </button>
                    )}
                    {remote && entry.updateAvailable && (
                      <button type="button" className="btn small primary" disabled={working} onClick={() => void install(entry, false)}>
                        <Icon name="download" size={14} />{t('lib.update')}
                      </button>
                    )}
                    {entry.installed === 'user' && (
                      <button type="button" className="btn small danger-outline" disabled={working} onClick={() => void uninstall(entry)}>
                        <Icon name="trash" size={14} />{t('lib.uninstall')}
                      </button>
                    )}
                    {entry.installed && (
                      <button type="button" className="btn small" disabled={busy !== null} onClick={() => void exportPack(p.path, p.name, true)}>
                        <Icon name="upload" size={14} />{t('lib.publish')}
                      </button>
                    )}
                    {entry.installed && (
                      <button type="button" className="btn small ghost" disabled={busy !== null} onClick={() => void exportPack(p.path, p.name, false)}>
                        {t('lib.export')}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>

        {(view?.extraInstalled.length ?? 0) > 0 && (
          <Section title={t('lib.extrasTitle')} lead={t('lib.extrasLead')}>
            <ul className="lib-list">
              {view!.extraInstalled.map((pack) => (
                <li key={`${pack.origin}:${pack.path}`} className="lib-pack">
                  <div className="lib-pack-main">
                    <div className="lib-pack-title"><b>{pack.name}</b><span className="muted">{pack.vendor}</span></div>
                    <div className="lib-pack-meta mono">{pack.path}</div>
                    <div className="lib-pack-badges">
                      <Badge kind={pack.origin === 'user' ? 'ok' : 'neutral'}>{pack.origin === 'user' ? t('lib.installedUser') : t('lib.installedBundled')}</Badge>
                      <Badge kind={SUPPORT_KIND[pack.support]}>{t(`lib.${pack.support}`)}</Badge>
                    </div>
                  </div>
                  <div className="lib-pack-actions">
                    <button
                      type="button"
                      className="btn small"
                      disabled={busy !== null}
                      onClick={() => void exportPack(pack.path, pack.name, true)}
                    >
                      {t('lib.publish')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {published?.description && (
          <Section title={t('lib.prTitle')} lead={t('lib.prLead')}>
            <pre className="lib-pr" tabIndex={0}>{published.description}</pre>
            <div className="lib-pr-actions">
              <button type="button" className="btn small" onClick={() => void copyDescription()}>{t('lib.copyDesc')}</button>
              <span className="muted small">{published.dir}</span>
            </div>
          </Section>
        )}
      </div>
    </div>
  );
}
