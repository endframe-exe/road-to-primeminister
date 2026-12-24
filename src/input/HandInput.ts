import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { CONFIG } from '../config.ts';
import type { InputFrame, InputSource } from './InputSource.ts';
import { OneEuroFilter2D } from './oneEuroFilter.ts';
import {
  HandLostTracker,
  PinchHysteresis,
  applyCursorSensitivity,
  computeCoverCrop,
  computeCursorMidpoint,
  computeHandSpan,
  computePinchRatio,
  isOpenPalm,
  type NormalizedLandmark,
} from './pinchMath.ts';
import type { HandWorkerInMessage, HandWorkerOutMessage } from './handWorker.ts';

export type HandStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'permission_denied'
  | 'no_camera'
  | 'model_failed';

export interface HandDebugMetrics {
  status: HandStatus;
  errorDetail: string | null;
  runningMode: 'worker' | 'main-thread' | 'none';
  workerFallbackReason: string | null;
  detectionRateHz: number;
  latencyMs: number;
  inferenceMs: number;
  pinchRatio: number;
  pinching: boolean;
  handDetected: boolean;
  openPalm: boolean;
  handTooClose: boolean;
  lowLight: boolean;
  averageLuma: number;
  modelLoadProgress: number;
  pinchOnThreshold: number;
  pinchOffThreshold: number;
}

export class HandInput implements InputSource {
  readonly kind = 'hand' as const;

  private readonly video: HTMLVideoElement;
  private readonly filter = new OneEuroFilter2D({
    minCutoff: CONFIG.hand.oneEuroMinCutoff,
    beta: CONFIG.hand.oneEuroBeta,
    dCutoff: CONFIG.hand.oneEuroDCutoff,
  });
  private readonly hysteresis = new PinchHysteresis(
    CONFIG.hand.pinchOnThreshold,
    CONFIG.hand.pinchOffThreshold,
  );
  private readonly lostTracker = new HandLostTracker(CONFIG.hand.handLostHoldMs);

  private stream: MediaStream | null = null;
  private worker: Worker | null = null;
  private mainLandmarker: HandLandmarker | null = null;
  private status: HandStatus = 'idle';
  private errorDetail: string | null = null;
  private runningMode: 'worker' | 'main-thread' | 'none' = 'none';
  private workerFallbackReason: string | null = null;

  private disposed = false;
  private inFlight = false;
  private rafOrVfcId: number | null = null;
  private usingVfc = false;
  private lastDispatchedVideoTime = -1;
  private lastDispatchMs = 0;
  private lastMainVideoTimestampMs = -1;

  private latestLandmarks: NormalizedLandmark[] | null = null;
  private latestFrame: InputFrame = {
    x: CONFIG.display.logicalWidth / 2,
    y: CONFIG.display.logicalHeight / 2,
    pinching: false,
    confidence: 0,
    t: 0,
  };

  private detectionTimestamps: number[] = [];
  private lastLatencyMs = 0;
  private lastInferenceMs = 0;
  private lastPinchRatio = Number.POSITIVE_INFINITY;
  private handDetected = false;
  private openPalm = false;
  private handTooClose = false;
  private lowLight = false;
  private averageLuma = 255;
  private modelLoadProgress = 0;
  private lastLumaCheckMs = 0;
  private sensitivity: number = CONFIG.hand.sensitivityDefault;
  private lumaCanvas: HTMLCanvasElement | null = null;
  private lumaCtx: CanvasRenderingContext2D | null = null;

  private onStatusChange?: (status: HandStatus, detail: string | null) => void;

  constructor(
    video: HTMLVideoElement,
    onStatusChange?: (status: HandStatus, detail: string | null) => void,
  ) {
    this.video = video;
    this.onStatusChange = onStatusChange;
  }

  async start(): Promise<void> {
    if (this.disposed) {
      return;
    }

    this.setStatus('loading', null);

    const cameraOk = await this.startCamera();
    if (!cameraOk || this.disposed) {
      return;
    }

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const wasmPath = `${origin}${CONFIG.hand.wasmPath}`;
    const modelPath = `${origin}${CONFIG.hand.modelPath}`;

    let modelBuffer: Uint8Array;
    try {
      modelBuffer = await this.fetchModelWithProgress(modelPath);
    } catch (fetchErr) {
      const reason = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
      this.runningMode = 'none';
      this.setStatus('model_failed', `Failed to load local hand model: ${reason}`);
      return;
    }

    if (this.disposed) {
      return;
    }

    try {
      await this.initWorker(wasmPath, modelPath, modelBuffer.slice(0));
      this.runningMode = 'worker';
      this.workerFallbackReason = null;
    } catch (workerErr) {
      const reason = workerErr instanceof Error ? workerErr.message : String(workerErr);
      this.workerFallbackReason = reason;
      console.warn(
        `[HandInput] Web Worker tracking unavailable (${reason}). Falling back to main thread throttled to new video frames.`,
      );
      this.terminateWorker();

      try {
        await this.initMainThread(wasmPath, modelPath, modelBuffer);
        this.runningMode = 'main-thread';
      } catch (mainErr) {
        const mainReason = mainErr instanceof Error ? mainErr.message : String(mainErr);
        this.runningMode = 'none';
        this.setStatus('model_failed', `Worker: ${reason}. Main thread: ${mainReason}`);
        return;
      }
    }

    if (this.disposed) {
      return;
    }

    this.setStatus('ready', null);
    this.scheduleNextFrame();
  }

  poll(nowMs = performance.now()): InputFrame {
    if (this.status !== 'ready') {
      return {
        x: CONFIG.display.logicalWidth / 2,
        y: CONFIG.display.logicalHeight / 2,
        pinching: false,
        confidence: 0,
        t: nowMs,
      };
    }

    if (!this.handDetected) {
      const missingFrame = this.lostTracker.onHandMissing(nowMs);
      if (!missingFrame.pinching) {
        this.hysteresis.reset();
      }
      this.latestFrame = missingFrame;
    }

    return { ...this.latestFrame };
  }

  getLatestLandmarks(): readonly NormalizedLandmark[] | null {
    return this.latestLandmarks;
  }

  getVideoElement(): HTMLVideoElement {
    return this.video;
  }

  setPinchThresholds(onThreshold: number, offThreshold: number): void {
    this.hysteresis.setThresholds(onThreshold, offThreshold);
  }

  getPinchThresholds(): { onThreshold: number; offThreshold: number } {
    return this.hysteresis.getThresholds();
  }

  setSensitivity(sensitivity: number): void {
    this.sensitivity = Math.max(
      CONFIG.hand.sensitivityMin,
      Math.min(CONFIG.hand.sensitivityMax, sensitivity),
    );
  }

  getSensitivity(): number {
    return this.sensitivity;
  }

  getMetrics(nowMs = performance.now()): HandDebugMetrics {
    this.pruneDetectionTimestamps(nowMs);
    return {
      status: this.status,
      errorDetail: this.errorDetail,
      runningMode: this.runningMode,
      workerFallbackReason: this.workerFallbackReason,
      detectionRateHz: this.detectionTimestamps.length,
      latencyMs: this.lastLatencyMs,
      inferenceMs: this.lastInferenceMs,
      pinchRatio: this.lastPinchRatio,
      pinching: this.latestFrame.pinching,
      handDetected: this.handDetected,
      openPalm: this.openPalm,
      handTooClose: this.handTooClose,
      lowLight: this.lowLight,
      averageLuma: this.averageLuma,
      modelLoadProgress: this.modelLoadProgress,
      pinchOnThreshold: this.hysteresis.getThresholds().onThreshold,
      pinchOffThreshold: this.hysteresis.getThresholds().offThreshold,
    };
  }

  private async fetchModelWithProgress(modelPath: string): Promise<Uint8Array> {
    this.modelLoadProgress = 0;
    const response = await fetch(modelPath);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} fetching ${modelPath}`);
    }
    const contentLength = Number(response.headers.get('content-length') ?? 0);
    if (!response.body) {
      const buf = new Uint8Array(await response.arrayBuffer());
      this.modelLoadProgress = 1;
      return buf;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        if (contentLength > 0) {
          this.modelLoadProgress = Math.min(0.99, received / contentLength);
        } else {
          this.modelLoadProgress = Math.min(0.95, received / (8 * 1024 * 1024));
        }
      }
    }
    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    this.modelLoadProgress = 1;
    return merged;
  }

  dispose(): void {
    this.disposed = true;
    this.cancelScheduledFrame();
    this.terminateWorker();
    this.mainLandmarker?.close();
    this.mainLandmarker = null;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.video.srcObject = null;
    this.filter.reset();
    this.hysteresis.reset();
    this.lostTracker.reset();
  }

  private setStatus(status: HandStatus, detail: string | null): void {
    this.status = status;
    this.errorDetail = detail;
    this.onStatusChange?.(status, detail);
  }

  private async startCamera(): Promise<boolean> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.setStatus('no_camera', 'Camera API (navigator.mediaDevices) is not available in this browser.');
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      if (this.disposed) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return false;
      }

      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play();
      return true;
    } catch (error) {
      const errName = error instanceof DOMException ? error.name : '';
      const errMsg = error instanceof Error ? error.message : String(error);

      if (
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        errName === 'SecurityError'
      ) {
        this.setStatus('permission_denied', errMsg);
      } else if (
        errName === 'NotFoundError' ||
        errName === 'DevicesNotFoundError' ||
        errName === 'OverconstrainedError' ||
        errName === 'NotReadableError'
      ) {
        this.setStatus('no_camera', errMsg);
      } else {
        this.setStatus('no_camera', errMsg);
      }
      return false;
    }
  }

  private initWorker(wasmPath: string, modelPath: string, modelBuffer: Uint8Array): Promise<void> {
    return new Promise((resolve, reject) => {
      if (typeof Worker === 'undefined' || typeof createImageBitmap !== 'function') {
        reject(new Error('Web Worker or createImageBitmap is unavailable in this environment.'));
        return;
      }

      let settled = false;
      const worker = new Worker(new URL('./handWorker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;

      const timeoutId = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Timed out initializing MediaPipe HandLandmarker in Web Worker.'));
        }
      }, 15000);

      worker.onerror = (ev) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeoutId);
          reject(new Error(ev.message || 'Worker script failed to load.'));
        }
      };

      worker.onmessage = (event: MessageEvent<HandWorkerOutMessage>) => {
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
          this.handleDetectionResult(msg.landmarks, msg.timestampMs, msg.inferenceMs);
          return;
        }

        if (msg.type === 'detect_error') {
          this.inFlight = false;
        }
      };

      const initMsg: HandWorkerInMessage = {
        type: 'init',
        wasmPath,
        modelPath,
        modelBuffer,
        numHands: CONFIG.hand.numHands,
        minHandDetectionConfidence: CONFIG.hand.minHandDetectionConfidence,
        minHandPresenceConfidence: CONFIG.hand.minHandPresenceConfidence,
        minTrackingConfidence: CONFIG.hand.minTrackingConfidence,
      };
      worker.postMessage(initMsg, [modelBuffer.buffer]);
    });
  }

  private async initMainThread(wasmPath: string, modelPath: string, modelBuffer: Uint8Array): Promise<void> {
    const fileset = await FilesetResolver.forVisionTasks(wasmPath);
    const commonOptions = {
      runningMode: 'VIDEO' as const,
      numHands: CONFIG.hand.numHands,
      minHandDetectionConfidence: CONFIG.hand.minHandDetectionConfidence,
      minHandPresenceConfidence: CONFIG.hand.minHandPresenceConfidence,
      minTrackingConfidence: CONFIG.hand.minTrackingConfidence,
    };

    try {
      this.mainLandmarker = await HandLandmarker.createFromOptions(fileset, {
        ...commonOptions,
        baseOptions: { modelAssetBuffer: modelBuffer, delegate: 'GPU' },
      });
    } catch {
      try {
        this.mainLandmarker = await HandLandmarker.createFromOptions(fileset, {
          ...commonOptions,
          baseOptions: { modelAssetBuffer: modelBuffer, delegate: 'CPU' },
        });
      } catch {
        this.mainLandmarker = await HandLandmarker.createFromOptions(fileset, {
          ...commonOptions,
          baseOptions: { modelAssetPath: modelPath, delegate: 'CPU' },
        });
      }
    }
  }

  private terminateWorker(): void {
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'dispose' } satisfies HandWorkerInMessage);
      } catch {
        // Ignore postMessage error during teardown.
      }
      this.worker.terminate();
      this.worker = null;
    }
  }

  private scheduleNextFrame(): void {
    if (this.disposed) {
      return;
    }

    const vfcVideo = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: (now: number, meta: unknown) => void) => number;
    };

    if (typeof vfcVideo.requestVideoFrameCallback === 'function') {
      this.usingVfc = true;
      this.rafOrVfcId = vfcVideo.requestVideoFrameCallback(() => {
        this.processVideoFrame();
        this.scheduleNextFrame();
      });
    } else {
      this.usingVfc = false;
      this.rafOrVfcId = window.requestAnimationFrame(() => {
        this.processVideoFrame();
        this.scheduleNextFrame();
      });
    }
  }

  private cancelScheduledFrame(): void {
    if (this.rafOrVfcId === null) {
      return;
    }
    const vfcVideo = this.video as HTMLVideoElement & {
      cancelVideoFrameCallback?: (id: number) => void;
    };
    if (this.usingVfc && typeof vfcVideo.cancelVideoFrameCallback === 'function') {
      vfcVideo.cancelVideoFrameCallback(this.rafOrVfcId);
    } else {
      window.cancelAnimationFrame(this.rafOrVfcId);
    }
    this.rafOrVfcId = null;
  }

  private processVideoFrame(): void {
    if (this.disposed || this.status !== 'ready') {
      return;
    }
    if (this.video.readyState < 2 || this.video.videoWidth === 0 || this.video.videoHeight === 0) {
      return;
    }
    if (this.inFlight) {
      return;
    }

    const currentVideoTime = this.video.currentTime;
    if (currentVideoTime === this.lastDispatchedVideoTime) {
      return;
    }

    const nowMs = performance.now();
    const minIntervalMs = 1000 / CONFIG.hand.trackingTargetFps;
    if (nowMs - this.lastDispatchMs < minIntervalMs * 0.85) {
      return;
    }

    this.lastDispatchedVideoTime = currentVideoTime;
    this.lastDispatchMs = nowMs;

    if (nowMs - this.lastLumaCheckMs >= CONFIG.hand.lowLightCheckIntervalMs) {
      this.lastLumaCheckMs = nowMs;
      this.sampleVideoLuminance();
    }

    if (this.runningMode === 'worker' && this.worker) {
      this.inFlight = true;
      createImageBitmap(this.video)
        .then((bitmap) => {
          if (this.disposed || !this.worker) {
            bitmap.close();
            this.inFlight = false;
            return;
          }
          const msg: HandWorkerInMessage = {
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

    if (this.runningMode === 'main-thread' && this.mainLandmarker) {
      const startMs = performance.now();
      const safeTimestamp = Math.max(this.lastMainVideoTimestampMs + 1, Math.round(nowMs));
      this.lastMainVideoTimestampMs = safeTimestamp;
      const result = this.mainLandmarker.detectForVideo(this.video, safeTimestamp);
      const landmarks = result.landmarks?.[0]
        ? result.landmarks[0].map((lm) => ({ x: lm.x, y: lm.y, z: lm.z }))
        : null;
      this.handleDetectionResult(landmarks, nowMs, performance.now() - startMs);
    }
  }

  private handleDetectionResult(
    landmarks: NormalizedLandmark[] | null,
    captureTimestampMs: number,
    inferenceMs: number,
  ): void {
    const nowMs = performance.now();
    this.lastLatencyMs = Math.max(0, nowMs - captureTimestampMs);
    this.lastInferenceMs = inferenceMs;
    this.detectionTimestamps.push(nowMs);
    this.pruneDetectionTimestamps(nowMs);

    this.latestLandmarks = landmarks;

    if (!landmarks || landmarks.length < 21) {
      this.handDetected = false;
      this.openPalm = false;
      this.handTooClose = false;
      this.lastPinchRatio = Number.POSITIVE_INFINITY;
      return;
    }

    this.handDetected = true;
    const vw = this.video.videoWidth || CONFIG.display.logicalWidth;
    const vh = this.video.videoHeight || CONFIG.display.logicalHeight;
    const crop = computeCoverCrop(vw, vh, CONFIG.display.logicalWidth, CONFIG.display.logicalHeight);
    const midpoint = computeCursorMidpoint(landmarks, crop);
    if (!midpoint) {
      this.handDetected = false;
      this.openPalm = false;
      this.handTooClose = false;
      return;
    }

    const mapped = applyCursorSensitivity(midpoint.x, midpoint.y, this.sensitivity);
    const filtered = this.filter.filter(mapped.x, mapped.y, nowMs);
    const clampedX = Math.max(0, Math.min(CONFIG.display.logicalWidth, filtered.x));
    const clampedY = Math.max(0, Math.min(CONFIG.display.logicalHeight, filtered.y));

    const aspectRatio = vw / vh;
    const ratio = computePinchRatio(landmarks, aspectRatio);
    this.lastPinchRatio = ratio;
    const pinching = this.hysteresis.update(ratio);

    const span = computeHandSpan(landmarks, aspectRatio);
    this.handTooClose = span > CONFIG.hand.handTooCloseSpan;
    this.openPalm = isOpenPalm(landmarks, aspectRatio);

    this.latestFrame = this.lostTracker.onHandDetected({
      x: clampedX,
      y: clampedY,
      pinching,
      confidence: 1,
      t: nowMs,
    });
  }

  private sampleVideoLuminance(): void {
    if (typeof document === 'undefined') return;
    if (!this.lumaCanvas) {
      this.lumaCanvas = document.createElement('canvas');
      this.lumaCanvas.width = 32;
      this.lumaCanvas.height = 18;
      this.lumaCtx = this.lumaCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!this.lumaCtx) return;
    try {
      this.lumaCtx.drawImage(this.video, 0, 0, 32, 18);
      const data = this.lumaCtx.getImageData(0, 0, 32, 18).data;
      let total = 0;
      const pixels = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        total += 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
      }
      this.averageLuma = pixels > 0 ? total / pixels : 255;
      this.lowLight = this.averageLuma < CONFIG.hand.lowLightLumaThreshold;
    } catch {
      // Ignore canvas read errors if video isn't ready.
    }
  }

  private pruneDetectionTimestamps(nowMs: number): void {
    const cutoff = nowMs - 1000;
    while (this.detectionTimestamps.length > 0 && (this.detectionTimestamps[0] ?? 0) < cutoff) {
      this.detectionTimestamps.shift();
    }
  }
}
