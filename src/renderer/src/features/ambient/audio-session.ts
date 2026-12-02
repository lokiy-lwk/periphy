// App-wide audio-reactive capture session. One instance owns the renderer capture so the feature
// keeps running while the Settings page is unmounted, and exposes a tiny store for the UI.
import { useSyncExternalStore } from 'react';
import type { AmbientConfig } from '../../../../shared/app-features';
import type { Rgb } from '../../../../shared/audio-reactive';
import { api } from '../../api';
import { AudioCaptureError, AudioReactiveCapture, type AudioCaptureErrorCode, type AudioCaptureOptions } from './audioCapture';

export interface AudioSessionState {
  active: boolean;
  starting: boolean;
  source: 'system' | 'mic';
  /** Last capture failure; `null` once a session starts. */
  error: AudioCaptureErrorCode | null;
  message: string | null;
  /** Frames sent to main since the session started (updated at most twice a second). */
  frames: number;
  lastAt: number | null;
}

const EMPTY: AudioSessionState = {
  active: false, starting: false, source: 'system', error: null, message: null, frames: 0, lastAt: null
};

/** Map the persisted ambient config to the renderer capture settings. */
export function audioCaptureOptions(config: AmbientConfig): AudioCaptureOptions {
  const audio = config.audio;
  return {
    source: audio.source,
    bands: audio.bands,
    sensitivity: audio.sensitivity,
    smoothing: audio.smoothing,
    gradient: audio.gradient,
    fps: config.fps
  };
}

function optionsKey(options: AudioCaptureOptions): string {
  return JSON.stringify([options.source, options.bands, options.sensitivity, options.smoothing, options.gradient, options.fps]);
}

class AudioSession {
  private capture: AudioReactiveCapture | null = null;
  private state: AudioSessionState = EMPTY;
  private readonly listeners = new Set<() => void>();
  private key = '';
  private failedKey = '';
  private generation = 0;
  private pendingFrame = false;
  private queuedFrame: Rgb[] | null = null;
  private frameCount = 0;
  private lastFrameAt = 0;
  private lastNotify = 0;

  getState = (): AudioSessionState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Start capturing with an explicit user action. Rejects with AudioCaptureError on failure. */
  async start(options: AudioCaptureOptions): Promise<void> {
    const key = optionsKey(options);
    if (this.state.active || this.state.starting) return;
    this.key = key;
    this.failedKey = '';
    this.queuedFrame = null;
    this.frameCount = 0;
    this.lastFrameAt = 0;
    this.lastNotify = 0;
    const generation = ++this.generation;
    this.set({ starting: true, source: options.source, error: null, message: null, frames: 0, lastAt: null });
    const capture = new AudioReactiveCapture();
    this.capture = capture;
    try {
      await capture.start(options, {
        frame: (colors) => this.send(colors),
        ended: () => this.fail('no-device', 'the audio input ended')
      });
      if (generation !== this.generation) {
        capture.stop();
        return;
      }
      this.set({ active: true, starting: false });
    } catch (e) {
      capture.stop();
      if (this.capture === capture) this.capture = null;
      if (generation !== this.generation) return;
      const error = e instanceof AudioCaptureError ? e : new AudioCaptureError('failed', e instanceof Error ? e.message : 'audio capture failed');
      this.failedKey = key;
      this.set({ active: false, starting: false, error: error.code, message: error.message });
      throw error;
    }
  }

  stop(): void {
    this.generation++;
    this.capture?.stop();
    this.capture = null;
    // Keep `pendingFrame` until the in-flight invoke settles: a restarted session must queue its
    // newest frame behind it rather than open a second concurrent channel.
    this.queuedFrame = null;
    this.key = '';
    this.set({ ...EMPTY, source: this.state.source });
  }

  /** Reconcile with the persisted config. Never auto-retries a failed configuration. */
  sync(config: AmbientConfig): void {
    const audio = config.audio;
    if (!audio.enabled) {
      if (this.state.active || this.state.starting || this.state.error) this.stop();
      this.failedKey = '';
      return;
    }
    const options = audioCaptureOptions(config);
    const key = optionsKey(options);
    if (this.state.starting) return;
    if (this.state.active) {
      if (this.key === key) return;
      // Only the source needs a new MediaStream; mapping/rate tweaks apply to the live engine.
      const capture = this.capture;
      if (capture && this.state.source === options.source) {
        capture.update(options);
        this.key = key;
        return;
      }
      this.stop();
    } else if (this.state.error && this.failedKey === key) {
      return;
    }
    void this.start(options).catch(() => undefined);
  }

  private send(colors: Rgb[]): void {
    this.frameCount++;
    this.lastFrameAt = Date.now();
    if (this.lastFrameAt - this.lastNotify > 500) {
      this.lastNotify = this.lastFrameAt;
      this.set({ frames: this.frameCount, lastAt: this.lastFrameAt });
    }
    // Latest-only bounded IPC: one invoke in flight, at most one newer frame waiting behind it.
    this.queuedFrame = colors;
    this.drain();
  }

  private drain(): void {
    if (this.pendingFrame) return;
    const colors = this.queuedFrame;
    if (!colors) return;
    this.queuedFrame = null;
    this.pendingFrame = true;
    void api.invoke('ambient:audio-frame', colors)
      .catch(() => undefined)
      .finally(() => {
        this.pendingFrame = false;
        this.drain();
      });
  }

  private fail(code: AudioCaptureErrorCode, message: string): void {
    this.capture?.stop();
    this.capture = null;
    this.generation++;
    this.queuedFrame = null;
    this.failedKey = this.key;
    this.set({ active: false, starting: false, error: code, message });
  }

  private set(patch: Partial<AudioSessionState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }
}

export const audioSession = new AudioSession();

/** React binding for the session store. */
export function useAudioSession(): AudioSessionState {
  return useSyncExternalStore(audioSession.subscribe, audioSession.getState, audioSession.getState);
}
