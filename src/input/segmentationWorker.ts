import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { CoverCrop } from './pinchMath.ts';
import { sampleConfidenceMaskToGrid } from './silhouetteMath.ts';

export type SegmentationWorkerInMessage =
  | {
      type: 'init';
      wasmPath: string;
      modelPath: string;
      modelBuffer?: Uint8Array;
    }
  | {
      type: 'segment';
      bitmap: ImageBitmap;
      timestampMs: number;
      crop: CoverCrop;
      gridCols: number;
      gridRows: number;
      mirror: boolean;
    }
  | {
      type: 'dispose';
    };

export type SegmentationWorkerOutMessage =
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
      grid: Float32Array;
      timestampMs: number;
      inferenceMs: number;
    }
  | {
      type: 'segment_error';
      reason: string;
      timestampMs: number;
    };

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<SegmentationWorkerInMessage>) => void) | null;
  postMessage(message: SegmentationWorkerOutMessage, transfer?: Transferable[]): void;
}

const workerScope = self as unknown as WorkerScopeLike;

let segmenter: ImageSegmenter | null = null;
let lastTimestampMs = -1;
let scratchGrid: Float32Array | null = null;

async function createInWorker(
  msg: Extract<SegmentationWorkerInMessage, { type: 'init' }>,
): Promise<'GPU' | 'CPU'> {
  const fileset = await FilesetResolver.forVisionTasks(msg.wasmPath, true);
  const commonOptions = {
    runningMode: 'VIDEO' as const,
    outputConfidenceMasks: true,
    outputCategoryMask: false,
  };
  const baseModelOption = msg.modelBuffer
    ? { modelAssetBuffer: msg.modelBuffer }
    : { modelAssetPath: msg.modelPath };

  try {
    segmenter = await ImageSegmenter.createFromOptions(fileset, {
      ...commonOptions,
      baseOptions: { ...baseModelOption, delegate: 'GPU' },
    });
    return 'GPU';
  } catch (gpuError) {
    try {
      segmenter = await ImageSegmenter.createFromOptions(fileset, {
        ...commonOptions,
        baseOptions: { ...baseModelOption, delegate: 'CPU' },
      });
      return 'CPU';
    } catch (cpuError) {
      const gpuMsg = gpuError instanceof Error ? gpuError.message : String(gpuError);
      const cpuMsg = cpuError instanceof Error ? cpuError.message : String(cpuError);
      throw new Error(`GPU failed (${gpuMsg}); CPU failed (${cpuMsg})`);
    }
  }
}

workerScope.onmessage = async (event: MessageEvent<SegmentationWorkerInMessage>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    try {
      const delegate = await createInWorker(msg);
      workerScope.postMessage({ type: 'init_ok', delegate });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      workerScope.postMessage({
        type: 'init_error',
        reason: `MediaPipe ImageSegmenter failed inside Web Worker: ${reason}`,
      });
    }
    return;
  }

  if (msg.type === 'segment') {
    const startMs = performance.now();
    try {
      if (!segmenter) return;

      const safeTimestamp = Math.max(lastTimestampMs + 1, Math.round(msg.timestampMs));
      lastTimestampMs = safeTimestamp;

      const len = msg.gridCols * msg.gridRows;
      if (!scratchGrid || scratchGrid.length !== len) {
        scratchGrid = new Float32Array(len);
      }

      let foundMask = false;
      segmenter.segmentForVideo(msg.bitmap, safeTimestamp, (result) => {
        const mask = result.confidenceMasks?.[0];
        if (mask && scratchGrid) {
          const floats = mask.getAsFloat32Array();
          sampleConfidenceMaskToGrid(
            floats,
            mask.width,
            mask.height,
            msg.crop,
            msg.gridCols,
            msg.gridRows,
            msg.mirror,
            scratchGrid,
          );
          foundMask = true;
        }
      });

      if (foundMask && scratchGrid) {
        const out = scratchGrid.slice();
        workerScope.postMessage(
          {
            type: 'result',
            grid: out,
            timestampMs: msg.timestampMs,
            inferenceMs: performance.now() - startMs,
          },
          [out.buffer],
        );
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      workerScope.postMessage({
        type: 'segment_error',
        reason,
        timestampMs: msg.timestampMs,
      });
    } finally {
      msg.bitmap.close();
    }
    return;
  }

  if (msg.type === 'dispose') {
    segmenter?.close();
    segmenter = null;
    scratchGrid = null;
  }
};
