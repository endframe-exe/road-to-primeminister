import type { FaceDetector } from '@mediapipe/tasks-vision';
import { CONFIG } from '../config.ts';
import {
  computeCoverCrop,
  extractFaceCenter,
  mapLandmarkToLogical,
  type NormalizedLandmark,
} from './pinchMath.ts';
import type { FaceWorkerInMessage, FaceWorkerOutMessage } from './faceWorker.ts';

export type FaceStatus = 'idle' | 'loading' | 'ready' | 'no_camera' | 'model_failed';

export interface FaceMetrics {
  status: FaceStatus;
  runningMode: 'worker' | 'main-thread' | 'none';
  rateHz: number;
  inferenceMs: number;
  faceDetected: boolean;
}

/**
 * Low-rate MediaPipe FaceDetector (blaze_face_short_range.tflite, self-hosted)
 * mapped through computeCoverCrop + mirrorLandmarkX so King Gloop's eyes follow
 * the player's face smoothly. Active only during the Boss Fight mode.
 */
export class FaceTracker {
  private readonly video: HTMLVideoElement;
  private worker: Worker | null = null;
  private mainDetector: FaceDetector | null = null;
  private status: FaceStatus = 'idle';
  private runningMode: 'worker' | 'main-thread' | 'none' = 'none';
  private active = false;
  private appHidden = false;
  private startPromise: Promise<void> | null = null;
  private ownStream: MediaStream | null = null;

  private rafId: number | null = null;
  private inFlight = false;
  private lastDispatchMs = 0;
  private lastVideoTime = -1;
  private lastMainTs = -1;

  private latestLogicalFace: { x: number; y: number } | null = null;
  private faceDetected = false;
  private sampleTimestamps: number[] = [];
  private lastInferenceMs = 0;
  private targetFps: number = CONFIG.face.targetFps;

  constructor(video: HTMLVideoElement) {
    this.video = video;
  }

  setTargetFps(fps: number): void {
    this.targetFps = Math.max(2, Math.min(12, fps));
  }

  setAppHidden(hidden: boolean): void {
    this.appHidden = hidden;
  }

  async start(): Promise<void> {
    if (this.active || this.startPromise) {
      return this.startPromise ?? Promise.resolve();
    }
    this.active = true;
    this.startPromise = this.initPipeline().finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  stop(): void {
    this.active = false;
    this.inFlight = false;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'dispose' } satisfies FaceWorkerInMessage);
      } catch {
        // Ignore teardown postMessage errors
      }
      this.worker.terminate();
      this.worker = null;
    }
    this.mainDetector?.close();
    this.mainDetector = null;
    if (this.ownStream) {
      for (const track of this.ownStream.getTracks()) track.stop();
      this.ownStream = null;
      this.video.srcObject = null;
    }
    this.status = 'idle';
    this.runningMode = 'none';
    this.latestLogicalFace = null;
    this.faceDetected = false;
    this.sampleTimestamps = [];
    this.lastInferenceMs = 0;
  }

  isReady(): boolean {
    return this.status === 'ready';
  }

  getLatestFaceLogical(): { x: number; y: number } | null {
    return this.latestLogicalFace;
  }

  getMetrics(nowMs = performance.now()): FaceMetrics {
    const cutoff = nowMs - 1000;
    while (this.sampleTimestamps.length > 0 && (this.sampleTimestamps[0] ?? 0) < cutoff) {
      this.sampleTimestamps.shift();
    }
    return {
      status: this.status,
      runningMode: this.runningMode,
      rateHz: this.sampleTimestamps.length,
      inferenceMs: this.lastInferenceMs,
      faceDetected: this.faceDetected,
    };
  }

  private async initPipeline(): Promise<void> {
    this.status = 'loading';

    if (!this.video.srcObject && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        this.ownStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (!this.active) {
          this.stop();
          return;
        }
        this.video.srcObject = this.ownStream;
        await this.video.play().catch(() => {});
      } catch {
        this.status = 'no_camera';
        return;
      }
    }

    if (!this.video.srcObject && this.video.readyState < 2) {
      this.status = 'no_camera';
      return;
    }

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const wasmPath = `${origin}${CONFIG.face.wasmPath}`;
    const modelPath = `${origin}${CONFIG.face.modelPath}`;

    let modelBuffer: Uint8Array;
    try {
      const res = await fetch(modelPath);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      modelBuffer = new Uint8Array(await res.arrayBuffer());
    } catch {
      this.status = 'model_failed';
      return;
    }

    if (!this.active) return;

    try {
      await this.initWorker(wasmPath, modelPath, modelBuffer.slice(0));
      this.runningMode = 'worker';
    } catch {
      try {
        await this.initMainThread(wasmPath, modelPath, modelBuffer);
        this.runningMode = 'main-thread';
      } catch {
        this.runningMode = 'none';
        this.status = 'model_failed';
        return;
      }
    }

    if (!this.active) return;
    this.status = 'ready';
    this.scheduleLoop();
  }

  private async initWorker(
    wasmPath: string,
    modelPath: string,
    modelBuffer: Uint8Array,
  ): Promise<void> {
    if (typeof Worker === 'undefined') throw new Error('Web Workers unavailable.');

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const worker = new Worker(new URL('./faceWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker = worker;

      const timeoutId = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Face worker timed out.'));
        }
      }, 15000);

      worker.onerror = (ev) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeoutId);
          reject(new Error(ev.message || 'Face worker error.'));
        }
      };

      worker.onmessage = (event: MessageEvent<FaceWorkerOutMessage>) => {
        const msg = event.data;
        if (msg.type === 'init_ok') {
          if (!settled) {
            settled = true;
            window.clearTimeout(timeoutId);
            resolve();
          }
          return;
        }
        if (msg.type === 'init_error') {
          if (!settled) {
            settled = true;
            window.clearTimeout(timeoutId);
            reject(new Error(msg.reason));
          }
          return;
        }
        if (msg.type === 'result') {
          this.inFlight = false;
          this.handleResult(msg.facePoint, msg.inferenceMs);
          return;
        }
        if (msg.type === 'detect_error') {
          this.inFlight = false;
        }
      };

      const initMsg: FaceWorkerInMessage = {
        type: 'init',
        wasmPath,
        modelPath,
        modelBuffer,
        minDetectionConfidence: CONFIG.face.minDetectionConfidence,
        minSuppressionThreshold: CONFIG.face.minSuppressionThreshold,
      };
      worker.postMessage(initMsg, [modelBuffer.buffer]);
    });
  }

  private async initMainThread(
    wasmPath: string,
    modelPath: string,
    modelBuffer: Uint8Array,
  ): Promise<void> {
    const { FaceDetector, FilesetResolver } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(wasmPath);
    const common = {
      runningMode: 'VIDEO' as const,
      minDetectionConfidence: CONFIG.face.minDetectionConfidence,
      minSuppressionThreshold: CONFIG.face.minSuppressionThreshold,
    };
    try {
      this.mainDetector = await FaceDetector.createFromOptions(fileset, {
        ...common,
        baseOptions: { modelAssetBuffer: modelBuffer, delegate: 'GPU' },
      });
    } catch {
      try {
        this.mainDetector = await FaceDetector.createFromOptions(fileset, {
          ...common,
          baseOptions: { modelAssetBuffer: modelBuffer, delegate: 'CPU' },
        });
      } catch {
        this.mainDetector = await FaceDetector.createFromOptions(fileset, {
          ...common,
          baseOptions: { modelAssetPath: modelPath, delegate: 'CPU' },
        });
      }
    }
  }

  private scheduleLoop(): void {
    if (!this.active) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.tickDetection();
      this.scheduleLoop();
    });
  }

  private tickDetection(): void {
    if (!this.active || this.appHidden || this.status !== 'ready' || this.inFlight) return;
    if (this.video.readyState < 2 || this.video.videoWidth === 0 || this.video.videoHeight === 0) {
      return;
    }

    const nowMs = performance.now();
    const minIntervalMs = 1000 / this.targetFps;
    if (nowMs - this.lastDispatchMs < minIntervalMs * 0.9) return;
    if (this.video.currentTime === this.lastVideoTime) return;

    this.lastVideoTime = this.video.currentTime;
    this.lastDispatchMs = nowMs;

    if (this.runningMode === 'worker' && this.worker) {
      this.inFlight = true;
      createImageBitmap(this.video)
        .then((bitmap) => {
          if (!this.active || !this.worker) {
            bitmap.close();
            this.inFlight = false;
            return;
          }
          const msg: FaceWorkerInMessage = {
            type: 'detect',
            bitmap,
            timestampMs: nowMs,
          };
          this.worker.postMessage(msg, [bitmap]);
        })
        .catch(() => {
          this.inFlight = false;
        });
      return;
    }

    if (this.runningMode === 'main-thread' && this.mainDetector) {
      const startMs = performance.now();
      const safeTs = Math.max(this.lastMainTs + 1, Math.round(nowMs));
      this.lastMainTs = safeTs;
      const res = this.mainDetector.detectForVideo(this.video, safeTs);
      const primary = res.detections?.[0];
      const pt = primary
        ? extractFaceCenter(primary, this.video.videoWidth, this.video.videoHeight)
        : null;
      this.handleResult(pt, performance.now() - startMs);
    }
  }

  private handleResult(facePoint: NormalizedLandmark | null, inferenceMs: number): void {
    const nowMs = performance.now();
    this.lastInferenceMs = inferenceMs;
    this.sampleTimestamps.push(nowMs);

    if (!facePoint) {
      this.faceDetected = false;
      return;
    }

    const vw = this.video.videoWidth || CONFIG.display.logicalWidth;
    const vh = this.video.videoHeight || CONFIG.display.logicalHeight;
    const crop = computeCoverCrop(vw, vh, CONFIG.display.logicalWidth, CONFIG.display.logicalHeight);
    this.latestLogicalFace = mapLandmarkToLogical(
      facePoint,
      crop,
      CONFIG.display.logicalWidth,
      CONFIG.display.logicalHeight,
    );
    this.faceDetected = true;
  }
}
