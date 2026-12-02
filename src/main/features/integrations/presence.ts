// Discord rich presence: INTERFACE ONLY. Nothing connects to Discord. A future implementation (Discord IPC
// pipe, with the user's own application id) plugs in by implementing PresenceProvider and being passed to
// registerAppFeatures({ presence }).
export interface PresenceActivity {
  details: string;
  state?: string;
  startedAt?: number;
}

export interface PresenceProvider {
  readonly id: string;
  /** True once a real implementation is installed. */
  readonly available: boolean;
  connect(): Promise<void>;
  setActivity(a: PresenceActivity): Promise<void>;
  clear(): Promise<void>;
  disconnect(): Promise<void>;
}

export class NullPresence implements PresenceProvider {
  readonly id = 'null';
  readonly available = false;
  async connect(): Promise<void> { /* stub */ }
  async setActivity(): Promise<void> { /* stub */ }
  async clear(): Promise<void> { /* stub */ }
  async disconnect(): Promise<void> { /* stub */ }
}
