import { CONFIG } from '../config.ts';
import { GameSimulation } from '../game/physics.ts';
import type { LevelDefinition } from '../game/types.ts';
import type { InputFrame } from '../input/InputSource.ts';
import { ReplayInput } from '../input/ReplayInput.ts';
import { Renderer } from '../render/renderer.ts';

export interface LastShotReplay {
  snapshotLevel: LevelDefinition;
  frames: InputFrame[];
}

export interface SaveClipResult {
  ok: boolean;
  message: string;
}

export interface LocalCanvasRecorderSession {
  stream: MediaStream;
  recorder: MediaRecorder;
  stopAndDownload(filename: string): Promise<void>;
}

/**
 * Shared local-only MediaRecorder helper used by both "Save Last Shot" and "Save Highlight".
 */
export function startLocalCanvasRecording(
  canvas: HTMLCanvasElement,
  fps = 30,
): { ok: true; session: LocalCanvasRecorderSession } | { ok: false; message: string } {
  if (typeof document === 'undefined' || typeof MediaRecorder === 'undefined') {
    return {
      ok: false,
      message: 'MediaRecorder is not supported in this browser.',
    };
  }

  const captureCanvas = canvas as HTMLCanvasElement & {
    captureStream?: (fps?: number) => MediaStream;
  };
  if (typeof captureCanvas.captureStream !== 'function') {
    return {
      ok: false,
      message: 'Canvas captureStream is not supported in this browser.',
    };
  }

  const stream = captureCanvas.captureStream(fps);
  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
    ? 'video/webm;codecs=vp9'
    : MediaRecorder.isTypeSupported('video/webm')
      ? 'video/webm'
      : '';

  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType })
    : new MediaRecorder(stream);

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  const stopPromise = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType || 'video/webm' }));
    };
  });

  recorder.start(100);

  return {
    ok: true,
    session: {
      stream,
      recorder,
      async stopAndDownload(filename: string) {
        recorder.stop();
        const blob = await stopPromise;
        for (const track of stream.getTracks()) {
          track.stop();
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      },
    },
  };
}

/**
 * Replays the last shot onto a canvas and records it with MediaRecorder ONLY when
 * explicitly requested by the user. The resulting file stays strictly on the device.
 */
export async function saveLastShotClip(shot: LastShotReplay): Promise<SaveClipResult> {
  if (typeof document === 'undefined') {
    return { ok: false, message: 'Document is unavailable.' };
  }

  const canvas = document.createElement('canvas');
  canvas.width = CONFIG.display.logicalWidth;
  canvas.height = CONFIG.display.logicalHeight;

  const rec = startLocalCanvasRecording(canvas, 30);
  if (!rec.ok) {
    return rec;
  }

  const sim = new GameSimulation();
  sim.loadLevel(shot.snapshotLevel);
  const replay = new ReplayInput(shot.frames);
  const renderer = new Renderer(canvas);

  const maxReplayMs = Math.max(
    1800,
    (shot.frames[shot.frames.length - 1]?.t ?? 500) + 1800,
  );
  let elapsedMs = 0;
  let lastWallMs = performance.now();

  await new Promise<void>((resolve) => {
    const stepFrame = (nowMs: number) => {
      const dtMs = Math.min(50, Math.max(10, nowMs - lastWallMs));
      lastWallMs = nowMs;
      elapsedMs += dtMs;

      const inputFrame = replay.poll(elapsedMs);
      sim.advance(dtMs / 1000, inputFrame);
      const state = sim.getRenderState();

      renderer.render(state, {
        showDebug: false,
        fps: 60,
        inputKind: 'replay',
        inputFrame,
        handVideo: null,
        handLandmarks: null,
        handMetrics: null,
      });

      const done =
        elapsedMs >= maxReplayMs ||
        state.status === 'won' ||
        state.status === 'lost' ||
        (state.shotsCompleted >= 1 && state.shotPhase === 'ready');

      if (done) {
        resolve();
        return;
      }
      window.requestAnimationFrame(stepFrame);
    };
    window.requestAnimationFrame(stepFrame);
  });

  await rec.session.stopAndDownload(`pinch-siege-shot-${Date.now()}.webm`);

  return {
    ok: true,
    message:
      'Shot clip saved to your Downloads folder. Recording ran only when pressed, and the file stays strictly on your device.',
  };
}
