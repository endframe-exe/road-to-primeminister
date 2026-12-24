import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { NormalizedLandmark } from './pinchMath.ts';

export type HandWorkerInMessage =
  | {
      type: 'init';
      wasmPath: string;
      modelPath: string;
      modelBuffer?: Uint8Array;
      numHands: number;
      minHandDetectionConfidence: number;
      minHandPresenceConfidence: number;
      minTrackingConfidence: number;
    }
  | {
      type: 'detect';
      bitmap: ImageBitmap;
      timestampMs: number;
    }
  | {
      type: 'dispose';
    };

export type HandWorkerOutMessage =
  | {
      type: 'init_ok';
      delegate: 'GPU' | 'CPU';
    }
  | {
      type: 'init_error';
      reason: string;
    }
  | {
      type: 'result';
      hands: NormalizedLandmark[][];
      timestampMs: number;
      inferenceMs: number;
    }
  | {
      type: 'detect_error';
      reason: string;
      timestampMs: number;
    };

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<HandWorkerInMessage>) => void) | null;
  postMessage(message: HandWorkerOutMessage): void;
}

const workerScope = self as unknown as WorkerScopeLike;

let handLandmarker: HandLandmarker | null = null;
let lastVideoTimestampMs = -1;

async function createInWorker(
  msg: Extract<HandWorkerInMessage, { type: 'init' }>,
): Promise<'GPU' | 'CPU'> {
  // Module workers cannot use importScripts; request ES module WASM loader first.
  const fileset = await FilesetResolver.forVisionTasks(msg.wasmPath, true);

  const commonOptions = {
    runningMode: 'VIDEO' as const,
    numHands: msg.numHands,
    minHandDetectionConfidence: msg.minHandDetectionConfidence,
    minHandPresenceConfidence: msg.minHandPresenceConfidence,
    minTrackingConfidence: msg.minTrackingConfidence,
  };

  const baseModelOption = msg.modelBuffer
    ? { modelAssetBuffer: msg.modelBuffer }
    : { modelAssetPath: msg.modelPath };

  try {
    handLandmarker = await HandLandmarker.createFromOptions(fileset, {
      ...commonOptions,
      baseOptions: {
        ...baseModelOption,
        delegate: 'GPU',
      },
    });
    return 'GPU';
  } catch (gpuError) {
    // Retry on CPU delegate inside the worker if WebGL/OffscreenCanvas is unavailable.
    try {
      handLandmarker = await HandLandmarker.createFromOptions(fileset, {
        ...commonOptions,
        baseOptions: {
          ...baseModelOption,
          delegate: 'CPU',
        },
      });
      return 'CPU';
    } catch (cpuError) {
      const gpuMsg = gpuError instanceof Error ? gpuError.message : String(gpuError);
      const cpuMsg = cpuError instanceof Error ? cpuError.message : String(cpuError);
      throw new Error(`GPU failed (${gpuMsg}); CPU failed (${cpuMsg})`);
    }
  }
}

workerScope.onmessage = async (event: MessageEvent<HandWorkerInMessage>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      const delegate = await createInWorker(msg);
      workerScope.postMessage({ type: 'init_ok', delegate });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      workerScope.postMessage({
        type: 'init_error',
        reason: `MediaPipe HandLandmarker failed inside Web Worker: ${reason}`,
      });
    }
    return;
  }

  if (msg.type === 'detect') {
    const startMs = performance.now();
    try {
      if (!handLandmarker) {
        return;
      }
      const safeTimestamp = Math.max(lastVideoTimestampMs + 1, Math.round(msg.timestampMs));
      lastVideoTimestampMs = safeTimestamp;

      const result = handLandmarker.detectForVideo(msg.bitmap, safeTimestamp);
      const hands: NormalizedLandmark[][] = (result.landmarks ?? []).map((hand) =>
        hand.map((lm) => ({ x: lm.x, y: lm.y, z: lm.z })),
      );

      workerScope.postMessage({
        type: 'result',
        hands,
        timestampMs: msg.timestampMs,
        inferenceMs: performance.now() - startMs,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      workerScope.postMessage({
        type: 'detect_error',
        reason,
        timestampMs: msg.timestampMs,
      });
    } finally {
      msg.bitmap.close();
    }
    return;
  }

  if (msg.type === 'dispose') {
    handLandmarker?.close();
    handLandmarker = null;
  }
};
