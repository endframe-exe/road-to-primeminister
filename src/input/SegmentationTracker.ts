import type { ImageSegmenter } from '@mediapipe/tasks-vision';
import { CONFIG } from '../config.ts';
import { computeCoverCrop } from './pinchMath.ts';
import { sampleConfidenceMaskToGrid } from './silhouetteMath.ts';
import type {
  SegmentationWorkerInMessage,
  SegmentationWorkerOutMessage,
} from './segmentationWorker.ts';

export type SegmentationStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'no_camera'
  | 'model_failed';

export interface SegmentationMetrics {
  status: SegmentationStatus;
  runningMode: 'worker' | 'main-thread' | 'none';
  rateHz: number;
  inferenceMs: number;
  latencyMs: number;
  targetFps: number;
  workerFallbackReason: string | null;
}

/**
 * Self-hosted MediaPipe ImageSegmenter (selfie_segmenter_landscape.tflite)
 * running in a dedicated Web Worker at 10-15 Hz independently of HandInput.
 */
export class SegmentationTracker {
  private readonly video: HTMLVideoElement;
  private worker: Worker | null = null;
  private mainSegmenter: ImageSegmenter | null = null;
  private status: SegmentationStatus = 'idle';
  private runningMode: 'worker' | 'main-thread' | 'none' = 'none';
  private workerFallbackReason: string | null = null;
  private active = false;
  private appHidden = false;
  private startPromise: Promise<void> | null = null;
  private ownStream: MediaStream | null = null;

  private rafId: number | null = null;
  private inFlight = false;
  private lastDispatchMs = 0;
  private lastVideoTime = -1;
  private lastMainTimestampMs = -1;

  private latestGrid: Float32Array | null = null;
  private sampleTimestamps: number[] = [];
  private lastInferenceMs = 0;
  private lastLatencyMs = 0;
  private targetFps: number = CONFIG.segmentation.targetFps;

  constructor(video: HTMLVideoElement) {
    this.video = video;
  }

  setTargetFps(fps: number): void {
    this.targetFps = Math.max(2, Math.min(20, fps));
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
        this.worker.postMessage({ type: 'dispose' } satisfies SegmentationWorkerInMessage);
      } catch {
        // Ignore teardown postMessage errors
      }
      this.worker.terminate();
      this.worker = null;
    }
    this.mainSegmenter?.close();
    this.mainSegmenter = null;
    if (this.ownStream) {
      for (const track of this.ownStream.getTracks()) {
        track.stop();
      }
      this.ownStream = null;
      this.video.srcObject = null;
    }
    this.status = 'idle';
    this.runningMode = 'none';
    this.latestGrid = null;
    this.sampleTimestamps = [];
    this.lastInferenceMs = 0;
    this.lastLatencyMs = 0;
  }

  isReady(): boolean {
    return this.status === 'ready';
  }

  getLatestGrid(): Float32Array | null {
    return this.latestGrid;
  }

  getMetrics(nowMs = performance.now()): SegmentationMetrics {
    const cutoff = nowMs - 1000;
    while (this.sampleTimestamps.length > 0 && (this.sampleTimestamps[0] ?? 0) < cutoff) {
      this.sampleTimestamps.shift();
    }
    return {
      status: this.status,
      runningMode: this.runningMode,
      rateHz: this.sampleTimestamps.length,
      inferenceMs: this.lastInferenceMs,
      latencyMs: this.lastLatencyMs,
      targetFps: this.targetFps,
      workerFallbackReason: this.workerFallbackReason,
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
    const wasmPath = `${origin}${CONFIG.segmentation.wasmPath}`;
    const modelPath = `${origin}${CONFIG.segmentation.modelPath}`;

    let modelBuffer: Uint8Array;
    try {
      const res = await fetch(modelPath);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      modelBuffer = new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      this.status = 'model_failed';
      this.workerFallbackReason = err instanceof Error ? err.message : String(err);
      return;
    }

    if (!this.active) return;

    try {
      await this.initWorker(wasmPath, modelPath, modelBuffer.slice(0));
      this.runningMode = 'worker';
      this.workerFallbackReason = null;
    } catch (workerErr) {
      this.workerFallbackReason = workerErr instanceof Error ? workerErr.message : String(workerErr);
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
    if (typeof Worker === 'undefined') {
      throw new Error('Web Workers unavailable.');
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const worker = new Worker(new URL('./segmentationWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker = worker;

      const timeoutId = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Segmentation worker timed out.'));
        }
      }, 15000);

      worker.onerror = (ev) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeoutId);
          reject(new Error(ev.message || 'Segmentation worker error.'));
        }
      };

      worker.onmessage = (event: MessageEvent<SegmentationWorkerOutMessage>) => {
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
          this.handleResult(msg.grid, msg.timestampMs, msg.inferenceMs);
          return;
        }
        if (msg.type === 'segment_error') {
          this.inFlight = false;
        }
      };

      const initMsg: SegmentationWorkerInMessage = {
        type: 'init',
        wasmPath,
        modelPath,
        modelBuffer,
      };
      worker.postMessage(initMsg, [modelBuffer.buffer]);
    });
  }

  private async initMainThread(
    wasmPath: string,
    modelPath: string,
    modelBuffer: Uint8Array,
  ): Promise<void> {
    const { FilesetResolver, ImageSegmenter } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(wasmPath);
    const common = {
      runningMode: 'VIDEO' as const,
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    };
    try {
      this.mainSegmenter = await ImageSegmenter.createFromOptions(fileset, {
        ...common,
        baseOptions: { modelAssetBuffer: modelBuffer, delegate: 'GPU' },
      });
    } catch {
      try {
        this.mainSegmenter = await ImageSegmenter.createFromOptions(fileset, {
          ...common,
          baseOptions: { modelAssetBuffer: modelBuffer, delegate: 'CPU' },
        });
      } catch {
        this.mainSegmenter = await ImageSegmenter.createFromOptions(fileset, {
          ...common,
          baseOptions: { modelAssetPath: modelPath, delegate: 'CPU' },
        });
      }
    }
  }

  private scheduleLoop(): void {
    if (!this.active) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.tickSegmentation();
      this.scheduleLoop();
    });
  }

  private tickSegmentation(): void {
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

    const crop = computeCoverCrop(
      this.video.videoWidth,
      this.video.videoHeight,
      CONFIG.display.logicalWidth,
      CONFIG.display.logicalHeight,
    );

    if (this.runningMode === 'worker' && this.worker) {
      this.inFlight = true;
      createImageBitmap(this.video)
        .then((bitmap) => {
          if (!this.active || !this.worker) {
            bitmap.close();
            this.inFlight = false;
            return;
          }
          const msg: SegmentationWorkerInMessage = {
            type: 'segment',
            bitmap,
            timestampMs: nowMs,
            crop,
            gridCols: CONFIG.segmentation.gridCols,
            gridRows: CONFIG.segmentation.gridRows,
            mirror: CONFIG.hand.mirrorVideo,
          };
          this.worker.postMessage(msg, [bitmap]);
        })
        .catch(() => {
          this.inFlight = false;
        });
      return;
    }

    if (this.runningMode === 'main-thread' && this.mainSegmenter) {
      const startMs = performance.now();
      const safeTs = Math.max(this.lastMainTimestampMs + 1, Math.round(nowMs));
      this.lastMainTimestampMs = safeTs;
      const out = new Float32Array(CONFIG.segmentation.gridCols * CONFIG.segmentation.gridRows);
      let ok = false;
      this.mainSegmenter.segmentForVideo(this.video, safeTs, (result) => {
        const mask = result.confidenceMasks?.[0];
        if (mask) {
          sampleConfidenceMaskToGrid(
            mask.getAsFloat32Array(),
            mask.width,
            mask.height,
            crop,
            CONFIG.segmentation.gridCols,
            CONFIG.segmentation.gridRows,
            CONFIG.hand.mirrorVideo,
            out,
          );
          ok = true;
        }
      });
      if (ok) {
        this.handleResult(out, nowMs, performance.now() - startMs);
      }
    }
  }

  private handleResult(grid: Float32Array, captureTimestampMs: number, inferenceMs: number): void {
    const nowMs = performance.now();
    this.latestGrid = grid;
    this.lastInferenceMs = inferenceMs;
    this.lastLatencyMs = Math.max(0, nowMs - captureTimestampMs);
    this.sampleTimestamps.push(nowMs);
  }
}
