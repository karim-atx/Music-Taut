/**
 * Hand tracker: MediaPipe Hand Landmarker in a Web Worker, with the main
 * thread as a fallback. Detection takes ~40 ms on a laptop, well over the
 * plan's ~12 ms limit for the main thread (PLAN.md, Tech stack: Threading).
 *
 * Add `?detect=main` to the URL to force the main thread (for comparing).
 */
import { TRACKING } from './config';
import type { Delegate, FromPoseWorker, FromWorker, PoseFrame, ToPoseWorker, ToWorker } from './workerProtocol';
import type { ZoomRect } from './zoom';
import type { HandFrame } from './types';

export type { Delegate } from './workerProtocol';

export interface DetectResult {
  hands: HandFrame[];
  /** Time MediaPipe spent on this frame, in ms. */
  detectionMs: number;
  /** People's bodies, when asked for (worker only). */
  poses?: PoseFrame[];
  poseMs?: number;
  /** The zoomed-in crop used for far-away hands on this frame, if any (worker only). */
  zoom?: ZoomRect | null;
  /** Re-find crops searched on this frame and hands they found (worker only; refind.ts). */
  refind?: { crops: number; found: number; ms: number };
  /** Worker time for this frame, from receiving it to posting the result, ms (worker only). */
  workerMs?: number;
}

export interface Tracker {
  /** 'GPU' or 'CPU': which delegate actually loaded. */
  delegate: Delegate;
  /** Where detection runs. */
  thread: 'worker' | 'main';
  /** Most hands it looks for right now. */
  maxHands: number;
  /** True when ?hands=N fixed the number (then it never changes). */
  fixedHands: boolean;
  /** Changes how many hands the full-frame tracker looks for (2 for one person; more for several). */
  setMaxHands(n: number): void;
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

async function createMainThreadTracker(maxHands: number, fixedHands: boolean, cpuOnly = false): Promise<Tracker> {
  const t0 = performance.now();
  // Only when the worker cannot be used: MediaPipe's code is then loaded a second time, for this thread.
  const { createLandmarker, increasingTimestamps, toHandFrames, warmUp } = await import('./landmarker');
  const { landmarker, delegate } = await createLandmarker(false, maxHands, undefined, cpuOnly);
  const loadMs = performance.now() - t0;
  const nextTs = increasingTimestamps();
  const warmupMs = typeof OffscreenCanvas === 'function' ? warmUp(landmarker, nextTs(0)) : 0;
  let current = maxHands;
  return {
    delegate,
    thread: 'main',
    get maxHands() {
      return current;
    },
    fixedHands,
    setMaxHands(n) {
      if (fixedHands || n === current) return;
      current = n;
      landmarker.setOptions({ numHands: n }).catch((err: unknown) => console.warn('Could not change the number of hands tracked.', err));
    },
    loadMs,
    warmupMs,
    canPose: false,
    busy: false,
    detect(video, timestampMs) {
      // A failed frame is a rejected promise, never a throw: a throw here stopped the frame loop for good.
      try {
        const t0 = performance.now();
        const hands = toHandFrames(landmarker.detectForVideo(video, nextTs(timestampMs)));
        return Promise.resolve({ hands, detectionMs: performance.now() - t0 });
      } catch (err) {
        return Promise.reject(err instanceof Error ? err : new Error(String(err)));
      }
    },
    close() {
      // close() can throw in Firefox (mediapipe issue #6433).
      try {
        landmarker.close();
      } catch (err) {
        console.warn('Could not close the hand landmarker.', err);
      }
    },
  };
}

const WORKER_START_TIMEOUT_MS = 30_000;

async function createWorkerTracker(maxHands: number, fixedHands: boolean, forceZoom: boolean, cpuOnly = false): Promise<Tracker> {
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
    const F = TRACKING.features;
    send({ type: 'init', maxHands, forceZoom, cpuOnly, confidence: { ...TRACKING.confidence }, crops: { refind: F.refindCrops, seeds: F.poseSeeds, zoom: F.zoomCrop || forceZoom } });
  }).catch((err: unknown) => {
    worker.terminate();
    throw err;
  });

  let nextId = 1;
  let current = maxHands;
  let useVideoFrame = typeof VideoFrame === 'function';
  let sentVideoFrame = false;
  let pending: { id: number; resolve: (r: DetectResult) => void; reject: (e: Error) => void } | null = null;

  // Pose runs in its own worker (made the first time it is asked for), so it
  // never holds up hand tracking. Its result is handed to the next hand result.
  let poseWorker: Worker | null = null;
  let poseBusy = false;
  let poseFailed = false;
  let poseFrameWarned = false;
  let poseId = 1;
  let freshPoses: { poses: PoseFrame[]; poseMs: number } | null = null;
  const startPose = (): Worker | null => {
    // Once the pose model has failed to load, no more frames are sent (before, one went every pose frame).
    if (poseFailed) return null;
    if (poseWorker) return poseWorker;
    try {
      poseWorker = new Worker(new URL('./pose.worker.ts', import.meta.url), { type: 'module' });
    } catch (err) {
      poseFailed = true;
      console.warn('Pose worker unavailable; grouping hands by position.', err);
      return null;
    }
    poseWorker.onerror = (e) => {
      poseFailed = true;
      poseBusy = false;
      console.warn('Pose worker failed; grouping hands by position.', e.message);
    };
    poseWorker.onmessage = (e: MessageEvent<FromPoseWorker>) => {
      poseBusy = false;
      const m = e.data;
      if (m.error) {
        if (m.loadFailed) {
          // The model could not load: stop for good and free the worker.
          console.warn('Pose Landmarker unavailable; grouping hands by position.', m.error);
          poseFailed = true;
          poseWorker?.terminate();
          poseWorker = null;
        } else if (!poseFrameWarned) {
          // One frame failed: the next ones may well work.
          poseFrameWarned = true;
          console.warn('Pose detection failed for a frame.', m.error);
        }
        return;
      }
      if (!m.poses) return;
      freshPoses = { poses: m.poses, poseMs: m.poseMs };
      send({ type: 'poses', poses: m.poses });
    };
    return poseWorker;
  };
  /** A pose frame to send when the pending hand result arrives. */
  let poseAfter: HTMLVideoElement | null = null;
  const sendPose = async (video: HTMLVideoElement, timestampMs: number): Promise<void> => {
    const pw = startPose();
    if (!pw || poseBusy) return;
    poseBusy = true;
    try {
      const image = useVideoFrame ? new VideoFrame(video, { timestamp: Math.round(timestampMs * 1000) }) : await createImageBitmap(video);
      const msg: ToPoseWorker = { type: 'pose', id: poseId++, image, timestampMs };
      pw.postMessage(msg, [image]);
    } catch (err) {
      poseBusy = false;
      console.warn('Could not send a frame to the pose worker.', err);
    }
  };

  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    if (!pending || !('id' in msg) || msg.id !== pending.id) return;
    const p = pending;
    pending = null;
    if (poseAfter) {
      void sendPose(poseAfter, performance.now());
      poseAfter = null;
    }
    if (msg.type === 'result') {
      const r: DetectResult = { hands: msg.hands, detectionMs: msg.detectionMs };
      if (freshPoses) {
        r.poses = freshPoses.poses;
        r.poseMs = freshPoses.poseMs;
        freshPoses = null;
      }
      if (msg.zoom !== undefined) r.zoom = msg.zoom;
      if (msg.refind) r.refind = msg.refind;
      if (msg.workerMs !== undefined) r.workerMs = msg.workerMs;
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
    get maxHands() {
      return current;
    },
    fixedHands,
    setMaxHands(n) {
      if (fixedHands || n === current) return;
      current = n;
      send({ type: 'max-hands', maxHands: n });
    },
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
        send({ type: 'frame', id, image, timestampMs }, [image]);
        // The pose frame goes once this hand result is back (QA-1 F2: run together on the GPU, a pose made the hand
        // result 34–44 ms later); its result comes with a later hand result.
        if (options?.pose) poseAfter = video;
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
      poseWorker?.postMessage({ type: 'close' } satisfies ToPoseWorker);
      poseWorker = null;
      pending?.reject(new Error('tracker closed'));
      pending = null;
    },
  };
}

/**
 * `?detect=main` forces the main thread; `?hands=N` fixes the most hands
 * looked for. Otherwise it starts at 2 (one person, TRACKING.soloHands) and
 * the app raises it to TRACKING.maxHands while several people are on camera.
 * `?zoom=1` (dev) keeps a centre crop of the far-hands zoom on, for testing.
 * `?delegate=cpu` (dev) runs detection on the CPU, to compare with the GPU.
 */
export async function createTracker(): Promise<Tracker> {
  const params = new URLSearchParams(location.search);
  const forceMain = params.get('detect') === 'main';
  const asked = Number(params.get('hands'));
  const fixed = Number.isInteger(asked) && asked >= 1 && asked <= 6;
  const maxHands = fixed ? asked : TRACKING.soloHands;
  const cpuOnly = params.get('delegate') === 'cpu';
  if (!forceMain && typeof Worker !== 'undefined' && typeof createImageBitmap === 'function') {
    try {
      return await createWorkerTracker(maxHands, fixed, params.get('zoom') === '1', cpuOnly);
    } catch (err) {
      console.warn('Hand tracking worker unavailable, detecting on the main thread.', err);
    }
  }
  return createMainThreadTracker(maxHands, fixed, cpuOnly);
}
