import { CONFIG } from '../config.ts';
import { computeByteTimeDomainRms, computeTimeDomainRms } from './shoutDetector.ts';

export type MicStatus = 'idle' | 'starting' | 'ready' | 'denied' | 'unavailable';

/**
 * WebAudio-only live microphone RMS monitor.
 * Never uses MediaRecorder, never saves audio samples, and never invokes speech recognition.
 */
export class MicrophoneVolumeInput {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private floatBuffer: Float32Array<ArrayBuffer> | null = null;
  private byteBuffer: Uint8Array<ArrayBuffer> | null = null;

  private status: MicStatus = 'idle';
  private errorDetail: string | null = null;
  private startPromise: Promise<boolean> | null = null;

  getStatus(): MicStatus {
    return this.status;
  }

  getErrorDetail(): string | null {
    return this.errorDetail;
  }

  async start(): Promise<boolean> {
    if (this.status === 'ready') {
      return true;
    }
    if (this.startPromise) {
      return this.startPromise;
    }

    this.startPromise = this.doStart();
    try {
      return await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  private async doStart(): Promise<boolean> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof AudioContext === 'undefined'
    ) {
      this.status = 'unavailable';
      this.errorDetail = 'WebAudio microphone input is unavailable in this browser.';
      return false;
    }

    this.status = 'starting';
    this.errorDetail = null;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });

      const ctx = new AudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = CONFIG.shout.fftSize;
      analyser.smoothingTimeConstant = 0.2;

      // Connect ONLY to AnalyserNode (never to ctx.destination) for volume reading only.
      source.connect(analyser);

      this.stream = stream;
      this.audioCtx = ctx;
      this.sourceNode = source;
      this.analyser = analyser;
      this.floatBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.byteBuffer = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      this.status = 'ready';
      return true;
    } catch (err) {
      this.stop();
      const name = err instanceof DOMException ? err.name : '';
      const msg = err instanceof Error ? err.message : String(err);
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        this.status = 'denied';
        this.errorDetail = msg || 'Microphone permission denied.';
      } else {
        this.status = 'unavailable';
        this.errorDetail = msg || 'No microphone available.';
      }
      return false;
    }
  }

  sampleRms(): number {
    if (this.status !== 'ready' || !this.analyser) {
      return 0;
    }
    if (typeof this.analyser.getFloatTimeDomainData === 'function' && this.floatBuffer) {
      this.analyser.getFloatTimeDomainData(this.floatBuffer);
      return computeTimeDomainRms(this.floatBuffer);
    }
    if (typeof this.analyser.getByteTimeDomainData === 'function' && this.byteBuffer) {
      this.analyser.getByteTimeDomainData(this.byteBuffer);
      return computeByteTimeDomainRms(this.byteBuffer);
    }
    return 0;
  }

  stop(): void {
    try {
      this.sourceNode?.disconnect();
    } catch {
      // Ignore disconnect failures during cleanup.
    }
    this.sourceNode = null;
    this.analyser = null;
    this.floatBuffer = null;
    this.byteBuffer = null;

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.status = 'idle';
    this.errorDetail = null;
  }
}
