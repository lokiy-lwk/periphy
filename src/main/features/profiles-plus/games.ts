// Read-only game library scan: Steam (libraryfolders.vdf + appmanifest_*.acf) and Epic (manifests and
// common install folders). Suggests executables for per-game profile rules. Never writes anything.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { GameEntry, GameScanResult } from '../../../shared/app-features';

// ---- Valve KeyValues (text VDF/ACF) --------------------------------------------------------
export type Vdf = { [key: string]: string | Vdf };

/** Minimal parser for Valve's text KeyValues format: quoted strings, { } blocks, // comments. */
export function parseVdf(text: string): Vdf {
  let i = 0;
  const n = text.length;
  const skip = () => {
    for (;;) {
      while (i < n && /\s/.test(text[i])) i++;
      if (text[i] === '/' && text[i + 1] === '/') { while (i < n && text[i] !== '\n') i++; } else break;
    }
  };
  const str = (): string | null => {
    skip();
    if (text[i] !== '"') return null;
    i++;
    let s = '';
    while (i < n && text[i] !== '"') {
      if (text[i] === '\\' && i + 1 < n) { i++; s += text[i] === 'n' ? '\n' : text[i] === 't' ? '\t' : text[i]; } else s += text[i];
      i++;
    }
    i++;
    return s;
  };
  const block = (depth: number): Vdf => {
    const out: Vdf = {};
    if (depth > 20) return out;
    for (;;) {
      skip();
      if (i >= n || text[i] === '}') { i++; return out; }
      const k = str();
      if (k === null) { i++; continue; }
      skip();
      if (text[i] === '{') { i++; out[k] = block(depth + 1); } else { const v = str(); if (v !== null) out[k] = v; }
    }
  };
  return block(0);
}

const asObj = (v: string | Vdf | undefined): Vdf => (v && typeof v === 'object' ? v : {});

/** Library folder paths listed in libraryfolders.vdf (new and old formats). */
export function steamLibraryPaths(vdfText: string): string[] {
  const doc = parseVdf(vdfText);
  const root = asObj(doc.libraryfolders ?? doc.LibraryFolders);
  const paths: string[] = [];
  for (const [k, v] of Object.entries(root)) {
    if (!/^\d+$/.test(k)) continue;
    if (typeof v === 'string') paths.push(v); // old format: "1" "D:\\Games"
    else if (typeof v.path === 'string') paths.push(v.path);
  }
  return paths;
}

export interface ManifestInfo { appid: string; name: string; installdir: string }
export function parseAppManifest(acfText: string): ManifestInfo | null {
  const s = asObj(parseVdf(acfText).AppState);
  if (typeof s.appid !== 'string' || typeof s.name !== 'string' || typeof s.installdir !== 'string') return null;
  return { appid: s.appid, name: s.name, installdir: s.installdir };
}

// ---- Executables ---------------------------------------------------------------------------
const JUNK = /(unins|setup|install|redist|vcredist|dxsetup|crash|report|helper|launcher_|updater|dotnet|ue4prereq|easyanticheat|battleye|eac_|cefprocess|notification)/i;

/** .exe basenames found up to `depth` folders deep (capped), junk filtered out. */
export function findExecutables(dir: string, depth = 2, cap = 12): string[] {
  const found: string[] = [];
  const walk = (d: string, level: number) => {
    let names: string[];
    try { names = readdirSync(d); } catch { return; }
    for (const name of names) {
      if (found.length >= cap) return;
      const full = join(d, name);
      if (/\.exe$/i.test(name)) { if (!JUNK.test(name)) found.push(name.toLowerCase()); continue; }
      if (level < depth && !name.startsWith('.')) { try { if (statSync(full).isDirectory()) walk(full, level + 1); } catch { /* ignore */ } }
    }
  };
  walk(dir, 0);
  return [...new Set(found)];
}

// ---- Scanners ------------------------------------------------------------------------------
export interface ScanRoots {
  steamRoots: string[];
  epicManifestDirs: string[];
  epicInstallDirs: string[];
}

export function defaultRoots(env: NodeJS.ProcessEnv = process.env): ScanRoots {
  const pf86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const pf = env.ProgramFiles ?? 'C:\\Program Files';
  const pd = env.ProgramData ?? 'C:\\ProgramData';
  const home = homedir();
  return {
    steamRoots: [join(pf86, 'Steam'), join(pf, 'Steam'), join(home, '.steam', 'steam'), join(home, '.local', 'share', 'Steam')],
    epicManifestDirs: [join(pd, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')],
    epicInstallDirs: [join(pf, 'Epic Games'), join(pf86, 'Epic Games'), 'D:\\Epic Games', 'D:\\Program Files\\Epic Games']
  };
}

const readText = (p: string): string | null => { try { return readFileSync(p, 'utf8'); } catch { return null; } };

export function scanSteam(roots: string[], out: GameEntry[], sources: string[], errors: string[]): void {
  const libs = new Set<string>();
  for (const root of roots) {
    const vdf = join(root, 'steamapps', 'libraryfolders.vdf');
    const txt = readText(vdf);
    if (txt === null) { if (existsSync(join(root, 'steamapps'))) libs.add(root); continue; }
    sources.push(vdf);
    libs.add(root);
    for (const p of steamLibraryPaths(txt)) libs.add(p);
  }
  for (const lib of libs) {
    const apps = join(lib, 'steamapps');
    let files: string[];
    try { files = readdirSync(apps).filter((f) => /^appmanifest_\d+\.acf$/.test(f)); } catch { continue; }
    for (const f of files) {
      const txt = readText(join(apps, f));
      const m = txt ? parseAppManifest(txt) : null;
      if (!m) { errors.push(`${f}: unreadable`); continue; }
      if (/^(Steamworks Common Redistributables|Steam Linux Runtime|Proton)/i.test(m.name)) continue;
      const installDir = join(apps, 'common', m.installdir);
      out.push({ id: `steam:${m.appid}`, launcher: 'steam', name: m.name, installDir, exes: findExecutables(installDir) });
    }
  }
}

export function scanEpic(manifestDirs: string[], installDirs: string[], out: GameEntry[], sources: string[], errors: string[]): void {
  const seen = new Set<string>();
  for (const dir of manifestDirs) {
    let files: string[];
    try { files = readdirSync(dir).filter((f) => f.endsWith('.item')); } catch { continue; }
    sources.push(dir);
    for (const f of files) {
      const txt = readText(join(dir, f));
      try {
        const j = JSON.parse(txt ?? '') as { DisplayName?: unknown; InstallLocation?: unknown; LaunchExecutable?: unknown; AppName?: unknown };
        if (typeof j.DisplayName !== 'string' || typeof j.InstallLocation !== 'string') continue;
        const launch = typeof j.LaunchExecutable === 'string' && /\.exe$/i.test(j.LaunchExecutable) ? [basename(j.LaunchExecutable).toLowerCase()] : [];
        const exes = [...new Set([...launch, ...findExecutables(j.InstallLocation)])];
        seen.add(j.InstallLocation.toLowerCase());
        out.push({ id: `epic:${String(j.AppName ?? f)}`, launcher: 'epic', name: j.DisplayName, installDir: j.InstallLocation, exes });
      } catch { errors.push(`${f}: unreadable`); }
    }
  }
  // Common install folders: one sub-folder per game (fallback when manifests are missing).
  for (const base of installDirs) {
    let names: string[];
    try { names = readdirSync(base); } catch { continue; }
    sources.push(base);
    for (const name of names) {
      const full = join(base, name);
      if (seen.has(full.toLowerCase()) || name === 'Launcher' || name === 'Directory') continue;
      try { if (!statSync(full).isDirectory()) continue; } catch { continue; }
      out.push({ id: `epic-dir:${name}`, launcher: 'epic', name, installDir: full, exes: findExecutables(full) });
    }
  }
}

export function scanGames(roots: ScanRoots = defaultRoots()): GameScanResult {
  const games: GameEntry[] = [];
  const sources: string[] = [];
  const errors: string[] = [];
  scanSteam(roots.steamRoots, games, sources, errors);
  scanEpic(roots.epicManifestDirs, roots.epicInstallDirs, games, sources, errors);
  games.sort((a, b) => a.name.localeCompare(b.name));
  return { games, sources, errors };
}
