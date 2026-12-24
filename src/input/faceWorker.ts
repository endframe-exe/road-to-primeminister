import { FaceDetector, FilesetResolver } from '@mediapipe/tasks-vision';
import type { NormalizedLandmark } from './pinchMath.ts';

export type FaceWorkerInMessage =
  | {
      type: 'init';
      wasmPath: string;
      modelPath: string;
      modelBuffer?: Uint8Array;
      minDetectionConfidence: number;
      minSuppressionThreshold: number;
    }
  | {
      type: 'detect';
      bitmap: ImageBitmap;
      timestampMs: number;
    }
  | {
      type: 'dispose';
    };

export type FaceWorkerOutMessage =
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
      facePoint: NormalizedLandmark | null;
      timestampMs: number;
      inferenceMs: number;
    }
  | {
      type: 'detect_error';
      reason: string;
      timestampMs: number;
    };

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<FaceWorkerInMessage>) => void) | null;
  postMessage(message: FaceWorkerOutMessage): void;
}

const workerScope = self as unknown as WorkerScopeLike;

let detector: FaceDetector | null = null;
let lastTs = -1;

async function createInWorker(
  msg: Extract<FaceWorkerInMessage, { type: 'init' }>,
): Promise<'GPU' | 'CPU'> {
  const fileset = await FilesetResolver.forVisionTasks(msg.wasmPath, true);
  const common = {
    runningMode: 'VIDEO' as const,
    minDetectionConfidence: msg.minDetectionConfidence,
    minSuppressionThreshold: msg.minSuppressionThreshold,
  };
  const baseModelOption = msg.modelBuffer
    ? { modelAssetBuffer: msg.modelBuffer }
    : { modelAssetPath: msg.modelPath };

  try {
    detector = await FaceDetector.createFromOptions(fileset, {
      ...common,
      baseOptions: { ...baseModelOption, delegate: 'GPU' },
    });
    return 'GPU';
  } catch (gpuErr) {
    try {
      detector = await FaceDetector.createFromOptions(fileset, {
        ...common,
        baseOptions: { ...baseModelOption, delegate: 'CPU' },
      });
      return 'CPU';
    } catch (cpuErr) {
      const gpuMsg = gpuErr instanceof Error ? gpuErr.message : String(gpuErr);
      const cpuMsg = cpuErr instanceof Error ? cpuErr.message : String(cpuErr);
      throw new Error(`GPU failed (${gpuMsg}); CPU failed (${cpuMsg})`);
    }
  }
}

export function extractFaceCenter(
  detection: {
    keypoints?: readonly { x: number; y: number }[];
    boundingBox?: { originX: number; originY: number; width: number; height: number };
  },
  frameWidth: number,
  frameHeight: number,
): NormalizedLandmark | null {
  const kp = detection.keypoints;
  if (kp && kp.length >= 3 && kp[2]) {
    return { x: kp[2].x, y: kp[2].y };
  }
  if (kp && kp.length >= 2 && kp[0] && kp[1]) {
    return { x: (kp[0].x + kp[1].x) * 0.5, y: (kp[0].y + kp[1].y) * 0.5 };
  }
  if (detection.boundingBox && frameWidth > 0 && frameHeight > 0) {
    const bb = detection.boundingBox;
    return {
      x: (bb.originX + bb.width * 0.5) / frameWidth,
      y: (bb.originY + bb.height * 0.45) / frameHeight,
    };
  }
  return null;
}

workerScope.onmessage = async (event: MessageEvent<FaceWorkerInMessage>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      const delegate = await createInWorker(msg);
      workerScope.postMessage({ type: 'init_ok', delegate });
    } catch (err) {
      workerScope.postMessage({
        type: 'init_error',
        reason: err instanceof Error ? err.message : String(err),
      });
    }
    return;
  }

  if (msg.type === 'detect') {
    const startMs = performance.now();
    try {
      if (!detector) return;
      const safeTs = Math.max(lastTs + 1, Math.round(msg.timestampMs));
      lastTs = safeTs;

      const res = detector.detectForVideo(msg.bitmap, safeTs);
      const primary = res.detections?.[0];
      const facePoint = primary
        ? extractFaceCenter(primary, msg.bitmap.width, msg.bitmap.height)
        : null;

      workerScope.postMessage({
        type: 'result',
        facePoint,
        timestampMs: msg.timestampMs,
        inferenceMs: performance.now() - startMs,
      });
    } catch (err) {
      workerScope.postMessage({
        type: 'detect_error',
        reason: err instanceof Error ? err.message : String(err),
        timestampMs: msg.timestampMs,
      });
    } finally {
      msg.bitmap.close();
    }
    return;
  }

  if (msg.type === 'dispose') {
    detector?.close();
    detector = null;
  }
};
