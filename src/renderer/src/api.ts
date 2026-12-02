import { useEffect, useState } from 'react';
import type { BridgeApi, EventChannel, EventMap } from '../../shared/ipc';

export const api: BridgeApi = window.periphy;

/** Subscribe to a main-process event; returns the latest payload (or `initial`). */
export function useEvent<C extends EventChannel>(channel: C, initial: EventMap[C] | null = null): EventMap[C] | null {
  const [v, setV] = useState<EventMap[C] | null>(initial);
  useEffect(() => api.on(channel, setV), [channel]);
  return v;
}

export function useDebounced<T extends unknown[]>(fn: (...args: T) => void, ms: number): (...args: T) => void {
  const [state] = useState(() => ({ t: 0 as unknown as ReturnType<typeof setTimeout>, fn }));
  state.fn = fn;
  return (...args: T) => {
    clearTimeout(state.t);
    state.t = setTimeout(() => state.fn(...args), ms);
  };
}

export const hex4 = (n: number) => `0x${n.toString(16).padStart(4, '0')}`;
