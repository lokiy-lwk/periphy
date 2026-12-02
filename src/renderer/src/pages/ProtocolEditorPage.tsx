import { useEffect, useRef, useState } from 'react';
import type { ProtocolIssue, ProtocolPreviewResult, ProtocolValidateResult } from '../../../shared/protocol-editor';
import { PROTOCOL_JSON_MAX_BYTES, utf8ByteLength } from '../../../shared/protocol-editor';
import { api } from '../api';
import { Icon } from '../components/icons';
import { Badge, Callout, PageHeader, Section, Select } from '../components/ui';
import { formatBytes } from '../lib/diagnostics-format';
import { setNavGuard } from '../lib/nav-guard';
import { t } from '../i18n';

type Busy = 'validate' | 'preview' | 'example' | null;

function IssueTable({ issues }: { issues: ProtocolIssue[] }) {
  if (issues.length === 0) return <p className="muted small">{t('protocolEditor.noProblems')}</p>;
  return (
    <div className="ui-table-scroll">
      <table className="mini">
        <thead>
          <tr>
            <th>{t('protocolEditor.colSeverity')}</th>
            <th>{t('protocolEditor.colWhere')}</th>
            <th>{t('protocolEditor.colMessage')}</th>
          </tr>
        </thead>
        <tbody>
          {issues.map((issue, i) => (
            <tr key={`${issue.severity}-${issue.where}-${i}`}>
              <td>
                <Badge kind={issue.severity === 'error' ? 'danger' : 'warn'}>
                  {issue.severity === 'error' ? t('protocolEditor.severityError') : t('protocolEditor.severityWarning')}
                </Badge>
              </td>
              <td className="mono">{issue.where}</td>
              <td>{issue.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ProtocolEditorPage() {
  const [text, setText] = useState('');
  const [validation, setValidation] = useState<ProtocolValidateResult | null>(null);
  const [settingKey, setSettingKey] = useState('');
  const [valueText, setValueText] = useState('');
  const [preview, setPreview] = useState<ProtocolPreviewResult | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [exampleName, setExampleName] = useState<string | null>(null);
  const requestId = useRef(0);
  const draftOpen = text.trim().length > 0;
  useEffect(() => { setNavGuard(() => draftOpen); return () => setNavGuard(null); }, [draftOpen]);

  const size = utf8ByteLength(text);
  const settings = validation?.settings ?? [];
  const errors = validation?.issues.filter((issue) => issue.severity === 'error') ?? [];
  const warnings = validation?.issues.filter((issue) => issue.severity === 'warning') ?? [];
  const canPreview = !!validation?.definition && settings.length > 0 && settingKey !== '';

  const applyValidation = (result: ProtocolValidateResult) => {
    setValidation(result);
    setPreview(null);
    const current = result.settings.find((setting) => setting.key === settingKey) ?? result.settings[0];
    setSettingKey(current?.key ?? '');
    setValueText(current?.default !== undefined ? JSON.stringify(current.default) : '');
  };

  const cancelPending = () => {
    requestId.current += 1;
    setBusy(null);
    setPreview(null);
  };

  const validate = async (source: string) => {
    if (!source.trim()) return;
    const id = ++requestId.current;
    setBusy('validate');
    setError(null);
    try {
      const result = await api.invoke('protocol:validate', source);
      if (id === requestId.current) applyValidation(result);
    } catch (e) {
      if (id === requestId.current) setError((e as Error).message);
    } finally {
      if (id === requestId.current) setBusy(null);
    }
  };

  const editText = (next: string) => {
    cancelPending();
    setText(next);
    setValidation(null);
    setError(null);
    setExampleName(null);
  };

  const loadExample = async () => {
    const id = ++requestId.current;
    setBusy('example');
    setError(null);
    try {
      const example = await api.invoke('protocol:example');
      if (id !== requestId.current) return;
      if (!example) {
        setError(t('protocolEditor.exampleMissing'));
        return;
      }
      setText(example.json);
      setValidation(null);
      setPreview(null);
      setExampleName(example.name);
      await validate(example.json);
    } catch (e) {
      if (id === requestId.current) setError((e as Error).message);
    } finally {
      if (id === requestId.current) setBusy(null);
    }
  };

  const chooseSetting = (key: string) => {
    cancelPending();
    setSettingKey(key);
    const setting = validation?.settings.find((item) => item.key === key);
    setValueText(setting?.default !== undefined ? JSON.stringify(setting.default) : '');
  };

  const previewFrame = async () => {
    const id = ++requestId.current;
    setBusy('preview');
    setError(null);
    setPreview(null);
    try {
      const result = await api.invoke('protocol:preview', { json: text, setting: settingKey, value: valueText });
      if (id === requestId.current) setPreview(result);
    } catch (e) {
      if (id === requestId.current) setError((e as Error).message);
    } finally {
      if (id === requestId.current) setBusy(null);
    }
  };

  return (
    <div className="page-scroll pg">
      <div className="page-inner">
        <PageHeader icon="sliders" title={t('protocolEditor.title')} lead={t('protocolEditor.lead')} />

        <Callout tone="info" icon="lock">{t('protocolEditor.safety')}</Callout>
        {error && <Callout tone="danger">{error}</Callout>}

        <Section icon="sliders" title={t('protocolEditor.jsonTitle')} lead={t('protocolEditor.jsonLead')}>
          <label className="ctl-label" htmlFor="protocol-editor-json">{t('protocolEditor.jsonLabel')}</label>
          <textarea
            id="protocol-editor-json"
            className="af-input mono ui-textarea"
            rows={16}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            value={text}
            placeholder={t('protocolEditor.placeholder')}
            onChange={(e) => editText(e.target.value)}
          />
          <div className="ui-actions">
            <button type="button" className="btn primary" disabled={busy !== null || text.trim() === ''} onClick={() => void validate(text)}>
              <Icon name="check" size={14} />
              {busy === 'validate' ? t('protocolEditor.validating') : t('protocolEditor.validate')}
            </button>
            <button type="button" className="btn" disabled={busy !== null} onClick={() => void loadExample()}>
              <Icon name="download" size={14} />
              {busy === 'example' ? t('protocolEditor.loadingExample') : t('protocolEditor.loadExample')}
            </button>
            <button type="button" className="btn ghost" disabled={busy !== null || (text === '' && !validation)} onClick={() => editText('')}>
              <Icon name="reset" size={14} />
              {t('protocolEditor.clear')}
            </button>
            <span className={`muted small${size > PROTOCOL_JSON_MAX_BYTES ? ' field-hint err' : ''}`}>
              {t('protocolEditor.size', { size: formatBytes(size), max: formatBytes(PROTOCOL_JSON_MAX_BYTES) })}
            </span>
          </div>
          {exampleName && <p className="row-desc">{t('protocolEditor.exampleLoaded', { name: exampleName })}</p>}
          {!validation && <p className="muted">{t('protocolEditor.empty')}</p>}
        </Section>

        {validation && (
          <Section
            icon="check"
            title={t('protocolEditor.results')}
            aside={
              errors.length > 0
                ? <Badge kind="danger">{t('protocolEditor.errorCount', { n: errors.length })}</Badge>
                : warnings.length > 0
                  ? <Badge kind="warn">{t('protocolEditor.warningCount', { n: warnings.length })}</Badge>
                  : <Badge kind="ok">{t('protocolEditor.noProblems')}</Badge>
            }
          >
            {validation.definition && (
              <dl className="facts ui-facts">
                <div><dt>{t('protocolEditor.id')}</dt><dd className="mono">{validation.definition.id || '—'}</dd></div>
                <div><dt>{t('protocolEditor.name')}</dt><dd>{validation.definition.name || '—'}</dd></div>
                <div><dt>{t('protocolEditor.model')}</dt><dd className="mono">{validation.definition.model || '—'}</dd></div>
                <div>
                  <dt>{t('protocolEditor.report')}</dt>
                  <dd className="mono">
                    {validation.definition.reportId === null ? '—' : `0x${validation.definition.reportId.toString(16).toUpperCase().padStart(2, '0')}`}
                    {' · '}
                    {validation.definition.reportLength === null ? '—' : `${validation.definition.reportLength} B`}
                    {validation.definition.method ? ` · ${validation.definition.method}` : ''}
                  </dd>
                </div>
                <div><dt>{t('protocolEditor.settingCount')}</dt><dd className="num">{validation.definition.settingCount}</dd></div>
                <div><dt>{t('protocolEditor.queryCount')}</dt><dd className="num">{validation.definition.queryCount}</dd></div>
                <div><dt>{t('protocolEditor.parserCount')}</dt><dd className="num">{validation.definition.parserCount}</dd></div>
              </dl>
            )}
            <IssueTable issues={validation.issues} />
          </Section>
        )}

        <Section icon="wave" title={t('protocolEditor.preview')} lead={t('protocolEditor.previewLead')}>
          {!validation && <p className="muted">{t('protocolEditor.previewEmpty')}</p>}
          {validation && !validation.definition && <p className="muted">{t('protocolEditor.noDefinition')}</p>}
          {validation?.definition && settings.length === 0 && <p className="muted">{t('protocolEditor.noSettings')}</p>}
          {validation?.definition && settings.length > 0 && (
            <>
              <div className="af-fields">
                <Select
                  label={t('protocolEditor.setting')}
                  value={settingKey}
                  options={settings.map((setting) => ({
                    value: setting.key,
                    label: setting.label === setting.key ? setting.key : `${setting.label} (${setting.key})`
                  }))}
                  onChange={chooseSetting}
                />
                <label className="af-field protocol-value-field">
                  <span className="ctl-label">{t('protocolEditor.value')}</span>
                  <input
                    className="af-input mono"
                    value={valueText}
                    spellCheck={false}
                    onChange={(e) => { cancelPending(); setValueText(e.target.value); }}
                    placeholder={t('protocolEditor.valuePlaceholder')}
                  />
                  <span className="field-hint">{t('protocolEditor.valueHint')}</span>
                </label>
                <button type="button" className="btn primary" disabled={busy !== null || !canPreview} onClick={() => void previewFrame()}>
                  <Icon name="play" size={14} />
                  {busy === 'preview' ? t('protocolEditor.previewing') : t('protocolEditor.previewButton')}
                </button>
              </div>

              {preview && preview.issues.length > 0 && <IssueTable issues={preview.issues} />}
              {preview && preview.usedDefault && <p className="muted small">{t('protocolEditor.usedDefault')}</p>}
              {preview && preview.frames.length === 0 && preview.ok && <p className="muted">{t('protocolEditor.noFrames')}</p>}
              {preview && preview.frames.length > 0 && (
                <>
                  <h3 className="sub-head">{t('protocolEditor.frames', { n: preview.frames.length })}</h3>
                  <div className="ui-table-scroll">
                    <table className="mini protocol-frames">
                      <thead>
                        <tr>
                          <th>{t('protocolEditor.colMethod')}</th>
                          <th>{t('protocolEditor.colReportId')}</th>
                          <th>{t('protocolEditor.colLength')}</th>
                          <th>{t('protocolEditor.colInferred')}</th>
                          <th>{t('protocolEditor.colFrame')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.frames.map((frame, i) => (
                          <tr key={i}>
                            <td className="mono">{frame.method}</td>
                            <td className="mono">0x{frame.reportId.toString(16).toUpperCase().padStart(2, '0')}</td>
                            <td className="mono">{t('protocolEditor.lengthValue', { payload: frame.reportLength, total: frame.totalLength })}</td>
                            <td>
                              {frame.inferred
                                ? <Badge kind="exp">{t('protocolEditor.inferred')}</Badge>
                                : <Badge kind="neutral">{t('protocolEditor.confirmed')}</Badge>}
                            </td>
                            <td><code className="mono protocol-frame-hex">{frame.hex}</code></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </Section>
      </div>
    </div>
  );
}
