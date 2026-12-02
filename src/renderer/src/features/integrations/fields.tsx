// Small controlled text fields for the integration forms: commit on blur, field-level validation.
import { useEffect, useId, useState } from 'react';
import { t, type MsgKey } from '../../i18n';

export function CommitText({ label, value, onCommit, validate, placeholder, hint, mono, type = 'text', maxLength, autoComplete }: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  validate?: (value: string) => MsgKey | null;
  placeholder?: string;
  hint?: string;
  mono?: boolean;
  type?: 'text' | 'url' | 'email';
  maxLength?: number;
  autoComplete?: string;
}) {
  const id = useId();
  const hintId = useId();
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<MsgKey | null>(null);

  // The dependency is deliberately the value only: saving another field must not overwrite this one.
  useEffect(() => { setDraft(value); setError(null); }, [value]);

  const commit = () => {
    const next = validate ? validate(draft) : null;
    setError(next);
    if (!next && draft !== value) onCommit(draft);
  };

  return (
    <div className="ui-field">
      <label className="field-label" htmlFor={id}>{label}</label>
      <input
        id={id}
        className={`af-input ${mono ? 'mono' : ''} ${error ? 'invalid' : ''}`}
        type={type}
        value={draft}
        maxLength={maxLength}
        placeholder={placeholder}
        autoComplete={autoComplete ?? 'off'}
        spellCheck={false}
        aria-invalid={!!error}
        aria-describedby={hintId}
        onChange={(e) => { setDraft(e.target.value); if (error) setError(null); }}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
      />
      <span id={hintId} className={`field-hint ${error ? 'err' : ''}`}>{error ? t(error) : hint}</span>
    </div>
  );
}

/** Never renders the saved password in clear text until the user explicitly reveals it. */
export function PasswordField({ label, value, onCommit, placeholder, hint, maxLength }: {
  label: string;
  value: string;
  onCommit: (value: string) => void;
  placeholder?: string;
  hint?: string;
  maxLength?: number;
}) {
  const id = useId();
  const hintId = useId();
  const [draft, setDraft] = useState(value);
  const [reveal, setReveal] = useState(false);

  useEffect(() => { setDraft(value); setReveal(false); }, [value]);

  const commit = () => { setReveal(false); if (draft !== value) onCommit(draft); };

  return (
    <div className="ui-field">
      <label className="field-label" htmlFor={id}>{label}</label>
      <div className="ui-inline">
        <input
          id={id}
          className="af-input mono"
          type={reveal ? 'text' : 'password'}
          value={draft}
          maxLength={maxLength}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={hintId}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        />
        <button type="button" className="btn small ghost" aria-pressed={reveal} onClick={() => setReveal(!reveal)}>
          {reveal ? t('common.hide') : t('common.show')}
        </button>
      </div>
      <span id={hintId} className="field-hint">{hint}</span>
    </div>
  );
}
