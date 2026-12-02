import { useCallback, useEffect, useRef, useState } from 'react';
import type { Macro, MacroRepeat, MacroStep, MacroTimeline } from '../../../shared/app-features';
import { api } from '../api';
import { useDialogs } from '../components/Dialogs';
import { Icon } from '../components/icons';
import { Callout, IconButton, Section, Select } from '../components/ui';
import { eventsToSteps, keyName, MOUSE_BUTTONS, type RecEvent } from '../features/macros/recorder';
import { fmtNumber, t } from '../i18n';

const blank = (): Macro => ({ id: '', name: t('macros.newName'), steps: [], repeat: { mode: 'once' }, createdAt: 0, updatedAt: 0 });

export function MacrosPage() {
  const dialogs = useDialogs();
  const [list, setList] = useState<Macro[]>([]);
  const [draft, setDraft] = useState<Macro | null>(null);
  const [dirty, setDirty] = useState(false);
  const [timeline, setTimeline] = useState<MacroTimeline | null>(null);

  const reload = useCallback(() => api.invoke('macros:list').then(setList), []);
  useEffect(() => { void reload(); return api.on('macros:changed', setList); }, [reload]);

  const edit = (patch: Partial<Macro>) => { setDraft((d) => (d ? { ...d, ...patch } : d)); setDirty(true); setTimeline(null); };
  const open = (m: Macro) => { setDraft(structuredClone(m)); setDirty(false); setTimeline(null); };

  const save = async () => {
    if (!draft) return;
    const saved = await api.invoke('macros:save', draft);
    setDraft(saved);
    setDirty(false);
    dialogs.toast('ok', t('macros.saved'));
  };
  const remove = async () => {
    if (!draft?.id) { setDraft(null); return; }
    if (!(await dialogs.confirm({ title: t('macros.deleteTitle'), body: t('macros.deleteBody', { name: draft.name }), confirmLabel: t('common.delete'), danger: true }))) return;
    await api.invoke('macros:delete', draft.id);
    setDraft(null);
  };
  const preview = async () => { if (draft) setTimeline(await api.invoke('macros:dryRun', draft)); };
  const play = async () => {
    if (!draft?.id) return;
    const r = await api.invoke('macros:play', draft.id);
    dialogs.toast(r.ok ? 'ok' : 'err', r.message);
  };

  return (
    <div className="page-scroll">
      <div className="page-inner">
        <header className="page-head">
          <h1>{t('macros.title')}</h1>
          <p className="lead">{t('macros.lead')}</p>
        </header>
        <Callout tone="info">{t('macros.playerNote')}</Callout>

        <div className="af-split">
          <aside className="af-list" aria-label={t('macros.title')}>
            <button type="button" className="btn primary" onClick={() => open(blank())}><Icon name="plus" size={15} />{t('macros.new')}</button>
            {list.length === 0 && <p className="muted">{t('macros.empty')}</p>}
            {list.map((m) => (
              <button key={m.id} type="button" className={`af-item ${draft?.id === m.id ? 'on' : ''}`} onClick={() => open(m)}>
                <span className="af-item-name">{m.name}</span>
                <span className="af-item-meta num">{t('macros.stepCount', { n: m.steps.length })}</span>
              </button>
            ))}
          </aside>

          <div className="af-main">
            {!draft && <p className="muted">{t('macros.pick')}</p>}
            {draft && (
              <>
                <Section title={t('macros.details')}>
                  <div className="af-fields">
                    <label className="af-field"><span className="ctl-label">{t('macros.name')}</span>
                      <input className="af-input" value={draft.name} maxLength={50} onChange={(e) => edit({ name: e.target.value })} /></label>
                    <RepeatEditor value={draft.repeat} onChange={(repeat) => edit({ repeat })} />
                  </div>
                  {draft.id && (
                    <p className="row-desc">{t('macros.actionId')} <code className="mono">macro:{draft.id}</code></p>
                  )}
                </Section>

                <Section title={t('macros.steps')} aside={<span className="num muted">{draft.steps.length}</span>}>
                  <StepList steps={draft.steps} onChange={(steps) => edit({ steps })} />
                  <Recorder onDone={(steps) => edit({ steps: [...draft.steps, ...steps] })} />
                </Section>

                <div className="af-actions">
                  <button type="button" className="btn primary" onClick={() => void save()} disabled={!dirty && !!draft.id}>{t('common.save')}</button>
                  <button type="button" className="btn" onClick={() => void preview()}><Icon name="play" size={14} />{t('macros.dryRun')}</button>
                  <button type="button" className="btn" onClick={() => void play()} disabled={!draft.id || dirty}>{t('macros.play')}</button>
                  <button type="button" className="btn ghost" onClick={() => void remove()}><Icon name="trash" size={14} />{t('common.delete')}</button>
                </div>

                {timeline && <TimelineView tl={timeline} />}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function RepeatEditor({ value, onChange }: { value: MacroRepeat; onChange: (r: MacroRepeat) => void }) {
  return (
    <div className="af-field af-repeat">
      <Select label={t('macros.repeat')} value={value.mode}
        options={(['once', 'count', 'whileHeld', 'toggle'] as const).map((m) => ({ value: m, label: t(`macros.repeat.${m}` as 'macros.repeat.once') }))}
        onChange={(mode) => onChange(mode === 'count' ? { mode, count: 2 } : { mode })} />
      {value.mode === 'count' && (
        <label className="af-field"><span className="ctl-label">{t('macros.times')}</span>
          <input className="af-input num" type="number" min={1} max={999} value={value.count}
            onChange={(e) => onChange({ mode: 'count', count: Math.max(1, Math.min(999, Number(e.target.value) || 1)) })} /></label>
      )}
    </div>
  );
}

function StepList({ steps, onChange }: { steps: MacroStep[]; onChange: (s: MacroStep[]) => void }) {
  const upd = (i: number, s: MacroStep) => onChange(steps.map((x, j) => (j === i ? s : x)));
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    const c = [...steps];
    [c[i], c[j]] = [c[j], c[i]];
    onChange(c);
  };
  return (
    <div className="af-steps">
      {steps.length === 0 && <p className="muted">{t('macros.noSteps')}</p>}
      {steps.map((s, i) => (
        <div key={i} className="af-step">
          <span className="af-step-n num">{i + 1}</span>
          {s.type === 'delay' && (
            <label className="af-inline"><span className="af-step-type">{t('macros.type.delay')}</span>
              <input className="af-input num" type="number" min={0} max={60000} step={10} value={s.ms} aria-label={t('macros.ms')}
                onChange={(e) => upd(i, { type: 'delay', ms: Math.max(0, Number(e.target.value) || 0) })} /> <span className="muted">ms</span></label>
          )}
          {s.type === 'key' && (
            <>
              <span className="af-step-type">{t('macros.type.key')}</span>
              <input className="af-input mono" value={s.key} aria-label={t('macros.keyName')} onChange={(e) => upd(i, { ...s, key: e.target.value })} />
              <Select compact hideLabel label={t('macros.action')} value={s.action} onChange={(action) => upd(i, { ...s, action })}
                options={(['press', 'down', 'up'] as const).map((a) => ({ value: a, label: t(`macros.act.${a}` as 'macros.act.press') }))} />
            </>
          )}
          {s.type === 'mouse' && (
            <>
              <span className="af-step-type">{t('macros.type.mouse')}</span>
              <Select compact hideLabel label={t('macros.button')} value={s.button} onChange={(button) => upd(i, { ...s, button })}
                options={MOUSE_BUTTONS.map((b) => ({ value: b, label: t(`macros.btn.${b}` as 'macros.btn.left') }))} />
              <Select compact hideLabel label={t('macros.action')} value={s.action} onChange={(action) => upd(i, { ...s, action })}
                options={(['click', 'down', 'up'] as const).map((a) => ({ value: a, label: t(`macros.act.${a === 'click' ? 'press' : a}` as 'macros.act.press') }))} />
            </>
          )}
          <span className="af-step-tools">
            <IconButton icon="chevron" label={t('macros.moveDown')} onClick={() => move(i, 1)} disabled={i === steps.length - 1} />
            <IconButton icon="chevronRight" label={t('macros.moveUp')} className="af-up" onClick={() => move(i, -1)} disabled={i === 0} />
            <IconButton icon="x" label={t('common.delete')} onClick={() => onChange(steps.filter((_, j) => j !== i))} />
          </span>
        </div>
      ))}
      <div className="af-add">
        <button type="button" className="btn small" onClick={() => onChange([...steps, { type: 'key', key: 'KeyA', action: 'press' }])}><Icon name="keyboard" size={13} />{t('macros.addKey')}</button>
        <button type="button" className="btn small" onClick={() => onChange([...steps, { type: 'mouse', button: 'left', action: 'click' }])}><Icon name="mouse" size={13} />{t('macros.addMouse')}</button>
        <button type="button" className="btn small" onClick={() => onChange([...steps, { type: 'delay', ms: 50 }])}><Icon name="timer" size={13} />{t('macros.addDelay')}</button>
      </div>
    </div>
  );
}

/** Records keyboard and mouse input ONLY while the capture area inside this window has focus. No global hooks. */
function Recorder({ onDone }: { onDone: (steps: MacroStep[]) => void }) {
  const [rec, setRec] = useState(false);
  const events = useRef<RecEvent[]>([]);
  const [count, setCount] = useState(0);
  const area = useRef<HTMLDivElement>(null);

  const push = (step: RecEvent['step']) => { events.current.push({ at: performance.now(), step }); setCount(events.current.length); };
  const start = () => { events.current = []; setCount(0); setRec(true); setTimeout(() => area.current?.focus(), 0); };
  const stop = () => { setRec(false); const steps = eventsToSteps(events.current); events.current = []; setCount(0); if (steps.length) onDone(steps); };

  return (
    <div className="af-rec">
      <div className="af-rec-bar">
        {!rec
          ? <button type="button" className="btn" onClick={start}><Icon name="rec" size={14} />{t('macros.record')}</button>
          : <button type="button" className="btn primary" onClick={stop}><Icon name="stop" size={14} />{t('macros.stopRecord')}</button>}
        <span className="muted">{rec ? t('macros.recording', { n: count }) : t('macros.recordHint')}</span>
      </div>
      {rec && (
        <div ref={area} className="af-rec-area" tabIndex={0} role="textbox" aria-label={t('macros.captureArea')}
          onKeyDown={(e) => { e.preventDefault(); if (!e.repeat) push({ type: 'key', key: keyName(e), action: 'down' }); }}
          onKeyUp={(e) => { e.preventDefault(); push({ type: 'key', key: keyName(e), action: 'up' }); }}
          onMouseDown={(e) => { e.preventDefault(); area.current?.focus(); push({ type: 'mouse', button: (['left', 'middle', 'right', 'back', 'forward'] as const)[e.button] ?? 'left', action: 'down' }); }}
          onMouseUp={(e) => push({ type: 'mouse', button: (['left', 'middle', 'right', 'back', 'forward'] as const)[e.button] ?? 'left', action: 'up' })}
          onContextMenu={(e) => e.preventDefault()}>
          {t('macros.captureHint')}
        </div>
      )}
    </div>
  );
}

function TimelineView({ tl }: { tl: MacroTimeline }) {
  const max = Math.max(1, tl.totalMs);
  return (
    <Section title={t('macros.timeline')} aside={<span className="num muted">{fmtNumber(tl.totalMs)} ms</span>}>
      {tl.warnings.map((w) => <Callout key={w} tone="warn">{w}</Callout>)}
      <ol className="af-timeline">
        {tl.entries.map((e, i) => (
          <li key={i}>
            <span className="num af-tl-at">{fmtNumber(e.atMs)} ms</span>
            <span className="af-tl-bar" style={{ ['--at' as string]: `${(e.atMs / max) * 100}%` }} aria-hidden="true" />
            <span>{e.label}</span>
          </li>
        ))}
      </ol>
      {tl.truncated && <p className="muted">{t('macros.truncated')}</p>}
    </Section>
  );
}
