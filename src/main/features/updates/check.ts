// Update check: a stub. Does nothing (no network) until a GitHub repo URL is configured. Even then it only
// asks the public GitHub releases API when the user clicks "Check" (never in the background), and only reports.
import type { UpdateCheckResult } from '../../../shared/app-features';

export function parseRepo(url: string): { owner: string; repo: string } | null {
  const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? { owner: m[1], repo: m[2] } : null;
}

const norm = (v: string) => v.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
export function isNewer(latest: string, current: string): boolean {
  const a = norm(latest);
  const b = norm(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) { if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0); }
  return false;
}

export async function checkForUpdates(repoUrl: string, current: string, fetchFn: typeof fetch = fetch): Promise<UpdateCheckResult> {
  if (!repoUrl.trim()) return { configured: false, checked: false, current, message: 'No repository configured; nothing was contacted.' };
  const r = parseRepo(repoUrl);
  if (!r) return { configured: true, checked: false, current, message: 'The repository URL must look like https://github.com/owner/repo.' };
  try {
    const res = await fetchFn(`https://api.github.com/repos/${r.owner}/${r.repo}/releases/latest`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'periphy-update-check' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { configured: true, checked: false, current, message: `GitHub answered ${res.status}.` };
    const j = (await res.json()) as { tag_name?: string; html_url?: string };
    const latest = String(j.tag_name ?? '');
    const newer = !!latest && isNewer(latest, current);
    return { configured: true, checked: true, current, latest, url: typeof j.html_url === 'string' ? j.html_url : undefined, message: newer ? 'A newer release is available.' : 'You are up to date.' };
  } catch (e) {
    return { configured: true, checked: false, current, message: (e as Error).message };
  }
}
