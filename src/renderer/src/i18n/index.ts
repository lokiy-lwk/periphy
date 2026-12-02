// Tiny i18n layer: French (default when the OS locale is French) and English.
// `t(key, vars)` reads the current language; components re-render through useLang() at the root.
// Plurals: a key `x` with vars.n looks up `x_one` / `x_other` first.
import { useSyncExternalStore } from 'react';
import { en, type Dict } from './en';
import { fr } from './fr';
import { loadPref, savePref } from '../lib/format';

export type Lang = 'fr' | 'en';
export type LangPref = Lang | 'auto';
export type MsgKey = keyof Dict;

const DICTS: Record<Lang, Dict> = { fr, en };

export function systemLang(): Lang {
  const langs = typeof navigator !== 'undefined' ? [navigator.language, ...(navigator.languages ?? [])] : [];
  return langs.some((l) => /^fr\b/i.test(l ?? '')) ? 'fr' : 'en';
}

let pref: LangPref = loadPref<LangPref>('lang', 'auto');
if (pref !== 'fr' && pref !== 'en') pref = 'auto';
let lang: Lang = pref === 'auto' ? systemLang() : pref;
const listeners = new Set<() => void>();
applyDocLang();

function applyDocLang() {
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export function getLang(): Lang { return lang; }
export function getLangPref(): LangPref { return pref; }
export function setLangPref(p: LangPref): void {
  pref = p;
  savePref('lang', p);
  lang = p === 'auto' ? systemLang() : p;
  applyDocLang();
  listeners.forEach((l) => l());
}

export function useLang(): Lang {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => lang);
}

type Vars = Record<string, string | number>;

function fill(s: string, vars?: Vars): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? (typeof vars[k] === 'number' ? fmtNumber(vars[k] as number) : String(vars[k])) : m));
}

export function t(key: MsgKey, vars?: Vars): string {
  const d = DICTS[lang];
  if (vars && typeof vars.n === 'number') {
    const one = lang === 'fr' ? Math.abs(vars.n) < 2 : vars.n === 1;
    const pk = `${key}_${one ? 'one' : 'other'}` as MsgKey;
    const ps = d[pk] ?? en[pk];
    if (ps) return fill(ps, vars);
  }
  return fill(d[key] ?? en[key] ?? String(key), vars);
}

/** Look up an optional key (e.g. a descriptor label by setting key); undefined when missing. */
export function tMaybe(key: string, vars?: Vars): string | undefined {
  const s = (DICTS[lang] as Record<string, string>)[key];
  return s === undefined ? undefined : fill(s, vars);
}

export function fmtNumber(n: number, digits?: number): string {
  try {
    return new Intl.NumberFormat(lang === 'fr' ? 'fr-FR' : 'en-US', digits === undefined ? { maximumFractionDigits: 2 } : { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  } catch { return String(n); }
}

export function fmtDate(ms: number): string {
  try { return new Date(ms).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return new Date(ms).toDateString(); }
}

export function fmtTime(ms: number): string {
  try { return new Date(ms).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-US'); } catch { return new Date(ms).toTimeString(); }
}
