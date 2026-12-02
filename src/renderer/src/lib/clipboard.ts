// Clipboard writes always go through the main process (`app:copyText`). Electron's renderer
// clipboard rejects or silently no-ops depending on focus and permissions, which used to produce
// a success toast for something that never reached the clipboard.
export type ClipboardInvoke = (channel: 'app:copyText', text: string) => Promise<unknown>;

/**
 * Build a copy function around an injected bridge call. Pure: no DOM and no globals, so the
 * contract (true only when main says true, never throws) is testable in plain node.
 */
export function createCopyText(invoke: ClipboardInvoke): (text: string) => Promise<boolean> {
  return async (text) => {
    try {
      return (await invoke('app:copyText', text)) === true;
    } catch {
      return false;
    }
  };
}

/** Copy through the main process. Returns false on any failure and never throws. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof window === 'undefined' || !window.periphy) return false;
    return await createCopyText((channel, value) => window.periphy.invoke(channel, value))(text);
  } catch {
    return false;
  }
}
