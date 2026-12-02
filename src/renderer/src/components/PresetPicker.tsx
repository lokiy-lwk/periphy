// Searchable EQ preset picker. Built-in and custom presets are filtered locally;
// the large game preset list is only queried (eq:searchGame) while the picker is open.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { EqPreset } from '../../../shared/types';
import { api } from '../api';
import { Icon } from './icons';
import { t, useLang } from '../i18n';

interface Props {
  model: string;
  builtIns: EqPreset[];
  customs: EqPreset[];
  gameCount: number;
  currentId: string | null;
  currentName: string;
  status?: string;
  disabled?: boolean;
  onApply: (p: EqPreset) => void;
}

const GAME_PAGE = 40;

export function PresetPicker({ model, builtIns, customs, gameCount, currentId, currentName, status, disabled, onApply }: Props) {
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [games, setGames] = useState<EqPreset[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  // Lazy game preset search, only while open; latest query wins.
  useEffect(() => {
    if (!open || gameCount === 0) return;
    let live = true;
    setLoading(true);
    const timer = setTimeout(() => {
      void api.invoke('eq:searchGame', model, query, query.trim() ? 80 : GAME_PAGE).then((r) => {
        if (live) { setGames(r); setLoading(false); }
      }).catch(() => { if (live) setLoading(false); });
    }, query ? 160 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [open, query, model, gameCount]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    input.current?.focus();
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const q = query.trim().toLowerCase();
  const match = (p: EqPreset) => !q || p.name.toLowerCase().includes(q);
  const groups = useMemo(() => [
    { label: t('picker.mine'), items: customs.filter(match) },
    { label: t('picker.builtin'), items: builtIns.filter(match) },
    { label: gameCount ? t('picker.gamesN', { n: gameCount }) : t('picker.games'), items: games ?? [] }
  ].filter((g) => g.items.length > 0), [customs, builtIns, games, q, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const flat = groups.flatMap((g) => g.items);

  useEffect(() => { setActive(0); }, [q]);

  const close = (focusTrigger = true) => {
    setOpen(false);
    setQuery('');
    if (focusTrigger) trigger.current?.focus();
  };
  const choose = (p: EqPreset) => { onApply(p); close(); };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(flat.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(flat.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (flat[active]) choose(flat[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') close(false);
  };

  useEffect(() => {
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, listId]);

  let n = -1;
  return (
    <div className="picker" ref={root}>
      <button ref={trigger} type="button" className="picker-trigger" disabled={disabled}
        aria-haspopup="listbox" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))}>
        <span className="picker-caption">{t('picker.preset')}</span>
        <span className="picker-value">{currentName}</span>
        {status && <span className="picker-status">{status}</span>}
        <Icon name="chevron" size={16} />
      </button>
      {open && (
        <div className="picker-pop">
          <div className="picker-search">
            <Icon name="search" size={16} />
            <input
              ref={input} type="text" role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
              aria-activedescendant={flat[active] ? `${listId}-${active}` : undefined} aria-label={t('picker.search')}
              placeholder={gameCount ? t('picker.searchN', { n: builtIns.length + customs.length + gameCount }) : t('picker.search')}
              value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey}
            />
          </div>
          <div className="picker-list" role="listbox" id={listId} aria-label={t('picker.list')}>
            {groups.map((g) => (
              <div role="group" aria-label={g.label} key={g.label}>
                <div className="picker-group">{g.label}</div>
                {g.items.map((p) => {
                  n++;
                  const i = n;
                  return (
                    <div key={p.id} id={`${listId}-${i}`} role="option" aria-selected={p.id === currentId}
                      className={`picker-option ${i === active ? 'active' : ''} ${p.id === currentId ? 'current' : ''}`}
                      onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(p)}>
                      <span>{p.name}</span>
                      {p.id === currentId && <Icon name="check" size={14} />}
                    </div>
                  );
                })}
              </div>
            ))}
            {flat.length === 0 && !loading && <div className="picker-empty">{t('picker.noMatch', { q: query })}</div>}
            {gameCount > 0 && (
              <div className="picker-foot">
                {loading ? t('picker.searching')
                  : !q && games && games.length < gameCount ? t('picker.showing', { a: games.length, b: gameCount })
                  : null}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
