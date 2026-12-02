// Renderer-side audio capture for audio-reactive lighting. Owns the MediaStream and the
// AnalyserNode, runs the pure engine, and hands one colour frame per zone to a sink. No main-process
// or device access happens here; stopping the session stops every track and closes the context.
import { AudioReactiveEngine, type AudioGradient, type Rgb } from '../../../../shared/audio-reactive';

export type AudioCaptureErrorCode = 'unsupported' | 'denied' | 'no-audio' | 'no-device' | 'failed';

export class AudioCaptureError extends Error {
  readonly code: AudioCaptureErrorCode;

  constructor(code: AudioCaptureErrorCode, message: string) {
    super(message);
    this.name = 'AudioCaptureError';
    this.code = code;
  }
}

export interface AudioCaptureOptions {
  source: 'system' | 'mic';
  bands: number;
  /** Percent, 10..300. */
  sensitivity: number;
  /** Percent, 0..95. */
  smoothing: number;
  gradient: AudioGradient;
  /** Output frames per second, 1..60. */
  fps: number;
}

export interface AudioCaptureSink {
  frame(colors: Rgb[]): void;
  /** The input disappeared (device unplugged, display capture stopped). */
  ended(): void;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const FFT_SIZE = 2048;

function captureError(e: unknown, source: 'system' | 'mic'): AudioCaptureError {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return new AudioCaptureError('denied', `${source === 'system' ? 'screen audio' : 'microphone'} permission denied`);
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return new AudioCaptureError('no-device', 'no audio input device');
  }
  if (name === 'NotSupportedError' || name === 'TypeError') {
    return new AudioCaptureError('unsupported', 'audio capture is not supported');
  }
  return new AudioCaptureError('failed', e instanceof Error ? e.message : 'audio capture failed');
}

export class AudioReactiveCapture {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;
  private input: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private sinkNode: GainNode | null = null;
  private engine: AudioReactiveEngine | null = null;
  private raf = 0;
  private lastFrameAt = 0;
  private bins: Uint8Array | null = null;
  private spectrum: Float32Array | null = null;
  private cleanup: Array<() => void> = [];
  private running = false;
  private generation = 0;
  private zones = 2;
  private minDelta = 1000 / 30;

  get active(): boolean { return this.running; }

  async start(options: AudioCaptureOptions, sink: AudioCaptureSink): Promise<void> {
    if (this.running) return;
    const generation = this.generation;
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!media || typeof media.getUserMedia !== 'function') {
      throw new AudioCaptureError('unsupported', 'mediaDevices is unavailable');
    }
    const source = options.source === 'mic' ? 'mic' : 'system';
    let stream: MediaStream;
    try {
      stream = source === 'system'
        ? await media.getDisplayMedia({ video: { frameRate: 2 }, audio: true })
        : await media.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch (e) {
      throw captureError(e, source);
    }
    // `stop()` may have run while the permission prompt was open; never start a stream the caller
    // already abandoned.
    if (generation !== this.generation) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    if (stream.getAudioTracks().length === 0) {
      for (const track of stream.getTracks()) track.stop();
      throw new AudioCaptureError('no-audio', source === 'system' ? 'system loopback audio is unavailable' : 'no microphone audio track');
    }

    try {
      const context = new AudioContext();
      this.context = context;
      if (context.state === 'suspended') await context.resume();
      if (generation !== this.generation) {
        for (const track of stream.getTracks()) track.stop();
        if (context.state !== 'closed') void context.close().catch(() => undefined);
        return;
      }
      this.stream = stream;
      const input = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      // The engine owns attack/release; the analyser must report the raw frame.
      analyser.smoothingTimeConstant = 0;
      analyser.minDecibels = -95;
      analyser.maxDecibels = -10;
      const sinkNode = context.createGain();
      sinkNode.gain.value = 0;
      input.connect(analyser);
      analyser.connect(sinkNode);
      sinkNode.connect(context.destination);
      this.input = input;
      this.analyser = analyser;
      this.sinkNode = sinkNode;
      const engine = new AudioReactiveEngine({
        bands: options.bands,
        sensitivity: clamp(options.sensitivity, 10, 300) / 100,
        smoothing: clamp(options.smoothing, 0, 95) / 100,
        gradient: options.gradient,
        sampleRate: context.sampleRate
      });
      this.engine = engine;
      this.bins = new Uint8Array(analyser.frequencyBinCount);
      this.spectrum = new Float32Array(analyser.frequencyBinCount);
      this.zones = engine.envelope.length;
      this.minDelta = 1000 / clamp(options.fps, 1, 60);
      // Watch every track: stopping a screen share ends the video track first, and the audio track
      // can outlive it for a moment on some platforms.
      for (const track of stream.getTracks()) {
        const onEnded = () => {
          if (!this.running) return;
          this.stop();
          sink.ended();
        };
        track.addEventListener('ended', onEnded);
        this.cleanup.push(() => track.removeEventListener('ended', onEnded));
      }
      this.running = true;
      this.lastFrameAt = 0;
      const loop = (now: number) => {
        if (!this.running) return;
        this.raf = requestAnimationFrame(loop);
        if (now - this.lastFrameAt < this.minDelta) return;
        this.lastFrameAt = now;
        const analyserNode = this.analyser;
        const bins = this.bins;
        const spectrum = this.spectrum;
        const engine = this.engine;
        if (!analyserNode || !bins || !spectrum || !engine) return;
        analyserNode.getByteFrequencyData(bins);
        for (let i = 0; i < bins.length; i++) spectrum[i] = bins[i] / 255;
        sink.frame(engine.compute(spectrum, this.zones));
      };
      this.raf = requestAnimationFrame(loop);
    } catch (e) {
      this.stop();
      for (const track of stream.getTracks()) track.stop();
      throw e instanceof AudioCaptureError ? e : captureError(e, source);
    }
  }

  /**
   * Apply mapping settings to the running capture. Only a source change needs a new MediaStream;
   * bands, sensitivity, smoothing, gradient and frame rate are all live-tunable.
   */
  update(options: AudioCaptureOptions): void {
    this.minDelta = 1000 / clamp(options.fps, 1, 60);
    const engine = this.engine;
    if (!engine) return;
    engine.setOptions({
      bands: options.bands,
      sensitivity: clamp(options.sensitivity, 10, 300) / 100,
      smoothing: clamp(options.smoothing, 0, 95) / 100,
      gradient: options.gradient
    });
    this.zones = engine.envelope.length;
  }

  stop(): void {
    this.generation++;
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    for (const off of this.cleanup) off();
    this.cleanup = [];
    if (this.input) this.input.disconnect();
    if (this.analyser) this.analyser.disconnect();
    if (this.sinkNode) this.sinkNode.disconnect();
    if (this.stream) for (const track of this.stream.getTracks()) track.stop();
    const context = this.context;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
    this.stream = null;
    this.context = null;
    this.input = null;
    this.analyser = null;
    this.sinkNode = null;
    this.engine = null;
    this.bins = null;
    this.spectrum = null;
  }
}
