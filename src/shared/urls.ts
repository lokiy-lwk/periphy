/** The only external host Periphy opens from the renderer: this project's own GitHub repository. */
const REPO_PATH = '/lokiy-lwk/periphy';

/**
 * True for `https://github.com/lokiy-lwk/periphy` and its sub-paths only.
 * A prefix check would also accept `github.com/lokiy-lwk/periphy-evil` or other paths on github.com.
 */
export function isPeriphyUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(String(raw));
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.hostname !== 'github.com' || u.port !== '') return false;
  if (u.username !== '' || u.password !== '') return false;
  return u.pathname === REPO_PATH || u.pathname.startsWith(`${REPO_PATH}/`);
}
