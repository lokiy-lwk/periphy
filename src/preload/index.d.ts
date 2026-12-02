import type { BridgeApi } from '../shared/ipc';

declare global {
  interface Window {
    periphy: BridgeApi;
  }
}

export {};
