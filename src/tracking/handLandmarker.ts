/**
 * Hand tracker: MediaPipe Hand Landmarker in a Web Worker, with the main
 * thread as a fallback. Detection takes ~40 ms on a laptop, well over the
 * plan's ~12 ms limit for the main thread (PLAN.md, Tech stack: Threading).
 *
 * Add `?detect=main` to the URL to force the main thread (for comparing).
 */
import { createLandmarker, increasingTimestamps, toHandFrames, warmUp } from './landmarker';
import { TRACKING } from './config';
import type { Delegate, FromWorker, PoseFrame, ToWorker } from './workerProtocol';
import type { HandFrame } from './types';

export { toHandFrames } from './landmarker';
export type { Delegate } from './workerProtocol';

export interface DetectResult {
  hands: HandFrame[];
  /** Time MediaPipe spent on this frame, in ms. */
  detectionMs: number;
  /** People's bodies, when asked for (worker only). */
  poses?: PoseFrame[];
  poseMs?: number;
}

export interface Tracker {
  /** 'GPU' or 'CPU': which delegate actually loaded. */
  delegate: Delegate;
  /** Where detection runs. */
  thread: 'worker' | 'main';
  /** Most hands it looks for. */
  maxHands: number;
  /** Time to load the model, and to run the first (warm-up) detection, in ms. */
  loadMs: number;
  warmupMs: number;
  /** Whether it can also find people's bodies (Pose Landmarker). */
  canPose: boolean;
  /** True while a frame is being detected; new camera frames are skipped meanwhile. */
  readonly busy: boolean;
  detect(video: HTMLVideoElement, timestampMs: number, options?: { pose?: boolean }): Promise<DetectResult>;
  close(): void;
}

async function createMainThreadTracker(maxHands: number): Promise<Tracker> {
  const t0 = performance.now();
  const { landmarker, delegate } = await createLandmarker(false, maxHands);
  const loadMs = performance.now() - t0;
  const nextTs = increasingTimestamps();
  const warmupMs = typeof OffscreenCanvas === 'function' ? warmUp(landmarker, nextTs(0)) : 0;
  return {
    delegate,
    thread: 'main',
    maxHands,
    loadMs,
    warmupMs,
    canPose: false,
    busy: false,
    detect(video, timestampMs) {
      const t0 = performance.now();
      const hands = toHandFrames(landmarker.detectForVideo(video, nextTs(timestampMs)));
      return Promise.resolve({ hands, detectionMs: performance.now() - t0 });
    },
    close() {
      landmarker.close();
    },
  };
}

const WORKER_START_TIMEOUT_MS = 30_000;

async function createWorkerTracker(maxHands: number): Promise<Tracker> {
  const worker = new Worker(new URL('./detect.worker.ts', import.meta.url), { type: 'module' });
  const send = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);

  const ready = await new Promise<{ delegate: Delegate; loadMs: number; warmupMs: number }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the detection worker did not start')), WORKER_START_TIMEOUT_MS);
    worker.onerror = (e) => {
      clearTimeout(timer);
      reject(new Error(e.message || 'the detection worker failed to load'));
    };
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      clearTimeout(timer);
      if (e.data.type === 'ready') resolve(e.data);
      else if (e.data.type === 'error') reject(new Error(e.data.message));
    };
    send({ type: 'init', maxHands });
  }).catch((err: unknown) => {
    worker.terminate();
    throw err;
  });

  let nextId = 1;
  let useVideoFrame = typeof VideoFrame === 'function';
  let sentVideoFrame = false;
  let pending: { id: number; resolve: (r: DetectResult) => void; reject: (e: Error) => void } | null = null;
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    if (!pending || !('id' in msg) || msg.id !== pending.id) return;
    const p = pending;
    pending = null;
    if (msg.type === 'result') {
      const r: DetectResult = { hands: msg.hands, detectionMs: msg.detectionMs };
      if (msg.poses) r.poses = msg.poses;
      if (msg.poseMs !== undefined) r.poseMs = msg.poseMs;
      if (msg.poseError) console.warn('Pose Landmarker unavailable; grouping hands by position.', msg.poseError);
      p.resolve(r);
    }
    else if (msg.type === 'error') {
      // Some browsers cannot read a VideoFrame in the worker: use ImageBitmap from now on.
      if (sentVideoFrame && useVideoFrame) {
        useVideoFrame = false;
        console.warn('Detection worker could not use VideoFrame; using ImageBitmap.', msg.message);
      }
      p.reject(new Error(msg.message));
    }
  };

  return {
    delegate: ready.delegate,
    thread: 'worker',
    maxHands,
    loadMs: ready.loadMs,
    warmupMs: ready.warmupMs,
    canPose: true,
    get busy() {
      return pending !== null;
    },
    async detect(video, timestampMs, options) {
      if (pending) throw new Error('detect() called while busy');
      const id = nextId++;
      const result = new Promise<DetectResult>((resolve, reject) => (pending = { id, resolve, reject }));
      try {
        // Hands the newest camera frame to the worker. A VideoFrame wraps the
        // camera's own buffer (no pixel copy); ImageBitmap is the fallback.
        const image = useVideoFrame ? new VideoFrame(video, { timestamp: Math.round(timestampMs * 1000) }) : await createImageBitmap(video);
        sentVideoFrame = !(image instanceof ImageBitmap);
        send({ type: 'frame', id, image, timestampMs, pose: options?.pose ?? false }, [image]);
      } catch (err) {
        pending = null;
        if (useVideoFrame) {
          useVideoFrame = false;
          console.warn('VideoFrame unavailable for detection; using ImageBitmap.', err);
        }
        throw err;
      }
      return result;
    },
    close() {
      send({ type: 'close' });
      pending?.reject(new Error('tracker closed'));
      pending = null;
    },
  };
}

/**
 * `?detect=main` forces the main thread; `?hands=N` sets the most hands
 * looked for (default 6, see TRACKING.maxHands).
 */
export async function createTracker(): Promise<Tracker> {
  const params = new URLSearchParams(location.search);
  const forceMain = params.get('detect') === 'main';
  const asked = Number(params.get('hands'));
  const maxHands = Number.isInteger(asked) && asked >= 1 && asked <= 6 ? asked : TRACKING.maxHands;
  if (!forceMain && typeof Worker !== 'undefined' && typeof createImageBitmap === 'function') {
    try {
      return await createWorkerTracker(maxHands);
    } catch (err) {
      console.warn('Hand tracking worker unavailable, detecting on the main thread.', err);
    }
  }
  return createMainThreadTracker(maxHands);
}
