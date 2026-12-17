/// <reference lib="webworker" />
/**
 * Hand detection worker: runs MediaPipe off the main thread, so drawing and
 * sound never wait for it (PLAN.md, Tech stack: Threading).
 * - When asked, it also runs the Pose Landmarker on the same frame (the main
 *   thread asks about once a second, and 5 times a second while more than 2
 *   hands are in view), loading that model the first time.
 * - Far-away hands (zoom.ts): when the pose shows a far-away person and the
 *   full frame gives fewer than 2 hands, a second hand tracker runs on a
 *   zoomed-in crop around that person; its hands are mapped back.
 * - The main thread sets how many hands the full-frame tracker looks for:
 *   2 for one person, so MediaPipe keeps following both hands from frame to
 *   frame and skips its palm detector; more once a second body is seen.
 */
import { installNetworkGuard } from './networkGuard';
import { createLandmarker, increasingTimestamps, toHandFrames, warmUp } from './landmarker';
import { createPoseLandmarker, toPoseFrames } from './pose';
import { ZoomPlanner, cropPixels, fromCrop, mergeHands, squareRect } from './zoom';
import type { FromWorker, PoseFrame, ToWorker } from './workerProtocol';
import type { HandFrame } from './types';
import type { HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';

installNetworkGuard();

// MediaPipe loads its wasm glue with `self.import(url)` when that exists, and
// clears `self.ModuleFactory` after each load. A second import() of the same
// module (the CPU fallback after the GPU try fails, or the pose model) is
// served from the module cache and does not run again, so set the global
// from the module's export.
(self as unknown as { import: (url: string) => Promise<void> }).import = async (url) => {
  const mod = (await import(/* @vite-ignore */ url)) as { default: unknown };
  (self as unknown as { ModuleFactory: unknown }).ModuleFactory = mod.default;
};

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (msg: FromWorker) => scope.postMessage(msg);
const nextTs = increasingTimestamps();
const nextPoseTs = increasingTimestamps();
let landmarker: HandLandmarker | null = null;
let pose: PoseLandmarker | null = null;
let poseLoading: Promise<void> | null = null;
let poseFailed = '';
// The zoomed-in tracker for far-away hands, made the first time it is needed.
let zoomLm: HandLandmarker | null = null;
let zoomLoading: Promise<void> | null = null;
let zoomFailed = false;
const nextZoomTs = increasingTimestamps();
const planner = new ZoomPlanner();
let crop: OffscreenCanvas | null = null;
let forceZoom = false;

function loadZoom(): void {
  if (zoomLm || zoomLoading || zoomFailed) return;
  // Stricter than the full-frame tracker: a phantom hand in the crop must not persist (Round 2 recordings).
  zoomLoading = createLandmarker(true, 2, { minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5 }).then(
    (m) => {
      zoomLm = m.landmarker;
    },
    () => {
      zoomFailed = true;
    },
  );
}

function loadPose(): void {
  if (pose || poseLoading || poseFailed) return;
  poseLoading = createPoseLandmarker(true).then(
    (p) => {
      pose = p;
    },
    (err: unknown) => {
      poseFailed = err instanceof Error ? err.message : String(err);
    },
  );
}

scope.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    forceZoom = msg.forceZoom ?? false;
    try {
      const t0 = performance.now();
      const made = await createLandmarker(true, msg.maxHands, undefined, msg.cpuOnly ?? false);
      landmarker = made.landmarker;
      const loadMs = performance.now() - t0;
      const warmupMs = warmUp(landmarker, nextTs(0));
      post({ type: 'ready', delegate: made.delegate, loadMs, warmupMs });
    } catch (err) {
      post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  } else if (msg.type === 'frame') {
    try {
      if (!landmarker) throw new Error('Hand tracking is not ready');
      const image = msg.image;
      const width = 'displayWidth' in image ? image.displayWidth : image.width;
      const height = 'displayHeight' in image ? image.displayHeight : image.height;
      const aspect = width / height;
      const t0 = performance.now();
      if (forceZoom && !planner.rect) planner.rect = squareRect(0.5, 0.5, 0.4, aspect);
      const runFull = planner.runFull;
      const full: HandFrame[] | null = runFull ? toHandFrames(landmarker.detectForVideo(image, nextTs(msg.timestampMs))) : null;
      // Far-away hands: the zoomed-in crop.
      const rect = planner.rect;
      let zoomed: HandFrame[] = [];
      if (rect) {
        loadZoom();
        if (zoomLm) {
          const px = cropPixels(rect, width);
          if (!crop || crop.width !== px) crop = new OffscreenCanvas(px, px);
          const c = crop.getContext('2d');
          if (c) {
            c.drawImage(image, rect.x0 * width, rect.y0 * height, rect.w * width, rect.h * height, 0, 0, px, px);
            zoomed = toHandFrames(zoomLm.detectForVideo(crop, nextZoomTs(msg.timestampMs))).map((h) => fromCrop(h, rect));
          }
        }
      }
      const detectionMs = performance.now() - t0;
      const out: FromWorker = { type: 'result', id: msg.id, hands: mergeHands(full ?? [], zoomed), detectionMs, zoom: rect, fullFrame: runFull };
      let poses: PoseFrame[] | null = null;
      if (msg.pose) {
        loadPose();
        if (pose) {
          const p0 = performance.now();
          poses = toPoseFrames(pose.detectForVideo(image, nextPoseTs(msg.timestampMs)));
          out.poses = poses;
          out.poseMs = performance.now() - p0;
        } else if (poseFailed) out.poseError = poseFailed;
      }
      planner.update(msg.timestampMs, full, zoomed, poses, aspect);
      post(out);
    } catch (err) {
      post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      msg.image.close();
    }
  } else if (msg.type === 'max-hands') {
    try {
      await landmarker?.setOptions({ numHands: msg.maxHands });
    } catch (err) {
      console.warn('Could not change the number of hands tracked.', err);
    }
  } else if (msg.type === 'close') {
    landmarker?.close();
    pose?.close();
    zoomLm?.close();
    landmarker = null;
    pose = null;
    zoomLm = null;
    scope.close();
  }
};
