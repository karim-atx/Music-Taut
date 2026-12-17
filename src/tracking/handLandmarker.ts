/**
 * Hand tracker: MediaPipe Hand Landmarker in a Web Worker, with the main
 * thread as a fallback. Detection takes ~40 ms on a laptop, well over the
 * plan's ~12 ms limit for the main thread (PLAN.md, Tech stack: Threading).
 *
 * Add `?detect=main` to the URL to force the main thread (for comparing).
 */
import { createLandmarker, increasingTimestamps, toHandFrames } from './landmarker';
import type { Delegate, FromWorker, ToWorker } from './workerProtocol';
import type { HandFrame } from './types';

export { toHandFrames } from './landmarker';
export type { Delegate } from './workerProtocol';

export interface DetectResult {
  hands: HandFrame[];
  /** Time MediaPipe spent on this frame, in ms. */
  detectionMs: number;
}

export interface Tracker {
  /** 'GPU' or 'CPU': which delegate actually loaded. */
  delegate: Delegate;
  /** Where detection runs. */
  thread: 'worker' | 'main';
  /** True while a frame is being detected; new camera frames are skipped meanwhile. */
  readonly busy: boolean;
  detect(video: HTMLVideoElement, timestampMs: number): Promise<DetectResult>;
  close(): void;
}

async function createMainThreadTracker(): Promise<Tracker> {
  const { landmarker, delegate } = await createLandmarker(false);
  const nextTs = increasingTimestamps();
  return {
    delegate,
    thread: 'main',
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

async function createWorkerTracker(): Promise<Tracker> {
  const worker = new Worker(new URL('./detect.worker.ts', import.meta.url), { type: 'module' });
  const send = (msg: ToWorker, transfer: Transferable[] = []) => worker.postMessage(msg, transfer);

  const delegate = await new Promise<Delegate>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the detection worker did not start')), WORKER_START_TIMEOUT_MS);
    worker.onerror = (e) => {
      clearTimeout(timer);
      reject(new Error(e.message || 'the detection worker failed to load'));
    };
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      clearTimeout(timer);
      if (e.data.type === 'ready') resolve(e.data.delegate);
      else if (e.data.type === 'error') reject(new Error(e.data.message));
    };
    send({ type: 'init' });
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
    if (msg.type === 'result') p.resolve({ hands: msg.hands, detectionMs: msg.detectionMs });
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
    delegate,
    thread: 'worker',
    get busy() {
      return pending !== null;
    },
    async detect(video, timestampMs) {
      if (pending) throw new Error('detect() called while busy');
      const id = nextId++;
      const result = new Promise<DetectResult>((resolve, reject) => (pending = { id, resolve, reject }));
      try {
        // Hands the newest camera frame to the worker. A VideoFrame wraps the
        // camera's own buffer (no pixel copy); ImageBitmap is the fallback.
        const image = useVideoFrame ? new VideoFrame(video, { timestamp: Math.round(timestampMs * 1000) }) : await createImageBitmap(video);
        sentVideoFrame = !(image instanceof ImageBitmap);
        send({ type: 'frame', id, image, timestampMs }, [image]);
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

export async function createTracker(): Promise<Tracker> {
  const forceMain = new URLSearchParams(location.search).get('detect') === 'main';
  if (!forceMain && typeof Worker !== 'undefined' && typeof createImageBitmap === 'function') {
    try {
      return await createWorkerTracker();
    } catch (err) {
      console.warn('Hand tracking worker unavailable, detecting on the main thread.', err);
    }
  }
  return createMainThreadTracker();
}
