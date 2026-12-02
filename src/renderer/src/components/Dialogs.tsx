// Promise-based confirm / prompt dialogs and toasts, provided once at the app root.
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons';
import { t } from '../i18n';

interface ConfirmOpts { title: string; body: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean }
interface PromptOpts { title: string; label: string; initial?: string; maxLength: number; confirmLabel?: string; validate?: (v: string) => string | null }
type ToastKind = 'ok' | 'warn' | 'err';

interface Api {
  confirm: (o: ConfirmOpts) => Promise<boolean>;
  prompt: (o: PromptOpts) => Promise<string | null>;
  toast: (kind: ToastKind, text: string) => void;
}

const Ctx = createContext<Api | null>(null);

export function useDialogs(): Api {
  const v = useContext(Ctx);
  if (!v) throw new Error('DialogProvider missing');
  return v;
}

type Open =
  | { kind: 'confirm'; o: ConfirmOpts; resolve: (v: boolean) => void }
  | { kind: 'prompt'; o: PromptOpts; resolve: (v: string | null) => void };

export function DialogProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [toasts, setToasts] = useState<Array<{ id: number; kind: ToastKind; text: string }>>([]);
  const seq = useRef(0);

  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((resolve) => setOpen({ kind: 'confirm', o, resolve })), []);
  const prompt = useCallback((o: PromptOpts) => new Promise<string | null>((resolve) => setOpen({ kind: 'prompt', o, resolve })), []);
  const toast = useCallback((kind: ToastKind, text: string) => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-2), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 7000 : 4200);
  }, []);
  const [api] = useState<Api>(() => ({ confirm, prompt, toast }));

  return (
    <Ctx.Provider value={api}>
      {children}
      {open && <Modal open={open} close={() => setOpen(null)} />}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <Icon name={t.kind === 'ok' ? 'check' : 'warn'} size={16} />
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

function Modal({ open, close }: { open: Open; close: () => void }) {
  const titleId = useId();
  const inputId = useId();
  const box = useRef<HTMLDivElement>(null);
  const restore = useRef<Element | null>(document.activeElement);
  const [value, setValue] = useState(open.kind === 'prompt' ? open.o.initial ?? '' : '');
  const trimmed = value.trim();
  const error = open.kind === 'prompt'
    ? (!trimmed ? t('dlg.enterName') : trimmed.length > open.o.maxLength ? t('dlg.maxChars', { n: open.o.maxLength }) : open.o.validate?.(trimmed) ?? null)
    : null;

  useEffect(() => {
    const boxEl = box.current;
    const destructive = open.kind === 'confirm' && open.o.danger;
    const el = boxEl?.querySelector<HTMLElement>('input')
      ?? boxEl?.querySelector<HTMLElement>(destructive ? '.btn.ghost' : '.btn.primary')
      ?? boxEl?.querySelector<HTMLElement>('.btn');
    el?.focus();
    if (el instanceof HTMLInputElement) el.select();
    const r = restore.current;
    return () => { if (r instanceof HTMLElement) r.focus(); };
  }, []);

  const finish = (ok: boolean) => {
    if (open.kind === 'confirm') open.resolve(ok);
    else open.resolve(ok && !error ? trimmed : null);
    close();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    if (e.key === 'Tab') {
      // Keep focus inside the dialog.
      const f = [...(box.current?.querySelectorAll<HTMLElement>('button, input') ?? [])].filter((x) => !x.hasAttribute('disabled'));
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };

  const danger = open.kind === 'confirm' && open.o.danger;
  return (
    <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) finish(false); }}>
      <div ref={box} className={`dialog ${danger ? 'is-danger' : ''}`} role={danger ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby={titleId} onKeyDown={onKey}>
        <h2 id={titleId}>{danger && <Icon name="warn" size={18} />}{open.o.title}</h2>
        {open.kind === 'confirm' && <div className="dialog-body">{open.o.body}</div>}
        {open.kind === 'prompt' && (
          <form className="dialog-body" onSubmit={(e) => { e.preventDefault(); if (!error) finish(true); }}>
            <label htmlFor={inputId} className="field-label">{open.o.label}</label>
            <input id={inputId} className="text-input" value={value} maxLength={open.o.maxLength}
              aria-invalid={!!error && value !== ''} aria-describedby={`${inputId}-hint`}
              onChange={(e) => setValue(e.target.value)} />
            <div id={`${inputId}-hint`} className={`field-hint ${error && value !== '' ? 'err' : ''}`}>
              {error && value !== '' ? error : `${trimmed.length}/${open.o.maxLength}`}
            </div>
          </form>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={() => finish(false)}>{(open.kind === 'confirm' && open.o.cancelLabel) || t('dlg.cancel')}</button>
          <button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} disabled={!!error} onClick={() => finish(true)}>
            {open.o.confirmLabel ?? (open.kind === 'prompt' ? t('common.save') : t('dlg.confirm'))}
          </button>
        </div>
      </div>
    </div>
  );
}
