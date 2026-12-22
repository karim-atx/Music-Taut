/// <reference lib="webworker" />
/**
 * Hand detection worker: runs MediaPipe off the main thread, so drawing and
 * sound never wait for it (PLAN.md, Tech stack: Threading).
 * - Pose runs in its own worker (pose.worker.ts), so it never holds up hands;
 *   its results are passed on here for the far-hands zoom.
 * - Re-finding lost hands (refind.ts): when the full frame misses a hand seen
 *   within the last 650 ms, a single-image hand landmarker searches a crop
 *   where that hand should be now; a hand found there is mapped back.
 * - Far-away hands (zoom.ts): when the pose shows a far-away person and the
 *   full frame finds no hands, a second hand tracker runs on a zoomed-in crop
 *   around that person; its hands are mapped back.
 * - The main thread sets how many hands the full-frame tracker looks for:
 *   2 for one person, so MediaPipe keeps following both hands from frame to
 *   frame and skips its palm detector; more once a second body is seen.
 */
import { setUpMediaPipeWorker } from './workerSetup';
import { createLandmarker, increasingTimestamps, toHandFrames, warmUp } from './landmarker';
import { ZoomPlanner, cropPixels, fromCrop, mergeHands, squareRect, type ZoomRect } from './zoom';
import { REFIND, RefindPlanner, addRefound, fromRefindCrop } from './refind';
import type { FromWorker, PoseFrame, ToWorker } from './workerProtocol';
import type { HandFrame } from './types';
import type { HandLandmarker } from '@mediapipe/tasks-vision';

setUpMediaPipeWorker();

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (msg: FromWorker) => scope.postMessage(msg);
const nextTs = increasingTimestamps();
let landmarker: HandLandmarker | null = null;
let cpuOnly = false;
// The zoomed-in tracker for far-away hands, made the first time it is needed.
let zoomLm: HandLandmarker | null = null;
let zoomLoading: Promise<void> | null = null;
let zoomFailed = false;
const nextZoomTs = increasingTimestamps();
const planner = new ZoomPlanner();
let crop: OffscreenCanvas | null = null;
let forceZoom = false;
// Re-find crops: a single-image landmarker (no tracking state; the crop moves every frame).
let refindLm: HandLandmarker | null = null;
let refindLoading: Promise<void> | null = null;
let refindFailed = false;
const refind = new RefindPlanner();
let refindCanvas: OffscreenCanvas | null = null;
/** Which crop searches run (sent at init from TRACKING.features; profiles.ts). */
let crops = { refind: true, seeds: true, zoom: true };
/** The latest pose result from the pose worker, used once by the zoom planner. */
let freshPoses: PoseFrame[] | null = null;

function loadZoom(): void {
  if (zoomLm || zoomLoading || zoomFailed) return;
  // Stricter than the full-frame tracker: a phantom hand in the crop must not persist (Round 2 recordings).
  zoomLoading = createLandmarker(true, 2, { minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5 }, cpuOnly).then(
    (m) => {
      zoomLm = m.landmarker;
    },
    () => {
      zoomFailed = true;
    },
  );
}

/**
 * The re-find landmarker is made at start (after the main one), so the first
 * lost hand does not wait for it. One hand per crop. Detection confidence 0.5
 * (the hand fills much of the crop, so the palm detector is surer than on the
 * whole frame), presence 0.5.
 */
function loadRefind(): void {
  if (refindLm || refindLoading || refindFailed) return;
  refindLoading = createLandmarker(true, 1, { minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 }, cpuOnly, 'IMAGE').then(
    (m) => {
      refindLm = m.landmarker;
    },
    () => {
      refindFailed = true;
    },
  );
}

/** Draws one region of the frame onto a square canvas of `px` pixels. */
function cropOf(image: ImageBitmap | VideoFrame, rect: ZoomRect, width: number, height: number, px: number, which: 'zoom' | 'refind'): OffscreenCanvas | null {
  let canvas = which === 'zoom' ? crop : refindCanvas;
  if (!canvas || canvas.width !== px) {
    canvas = new OffscreenCanvas(px, px);
    if (which === 'zoom') crop = canvas;
    else refindCanvas = canvas;
  }
  const c = canvas.getContext('2d');
  if (!c) return null;
  c.drawImage(image, rect.x0 * width, rect.y0 * height, rect.w * width, rect.h * height, 0, 0, px, px);
  return canvas;
}

scope.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    forceZoom = msg.forceZoom ?? false;
    cpuOnly = msg.cpuOnly ?? false;
    if (msg.crops) crops = msg.crops;
    try {
      const t0 = performance.now();
      const made = await createLandmarker(true, msg.maxHands, msg.confidence, cpuOnly);
      landmarker = made.landmarker;
      const loadMs = performance.now() - t0;
      const warmupMs = warmUp(landmarker, nextTs(0));
      post({ type: 'ready', delegate: made.delegate, loadMs, warmupMs });
      if (crops.refind || crops.seeds) loadRefind();
    } catch (err) {
      post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  } else if (msg.type === 'frame') {
    const w0 = performance.now();
    try {
      if (!landmarker) throw new Error('Hand tracking is not ready');
      const image = msg.image;
      const width = 'displayWidth' in image ? image.displayWidth : image.width;
      const height = 'displayHeight' in image ? image.displayHeight : image.height;
      const aspect = width / height;
      const t0 = performance.now();
      if (forceZoom && !planner.rect) planner.rect = squareRect(0.5, 0.5, 0.4, aspect);
      // Without the zoom crop (crops.zoom off) the full frame always runs and no crop is planned.
      if (!crops.zoom) planner.rect = null;
      const runFull = planner.runFull;
      const full: HandFrame[] | null = runFull ? toHandFrames(landmarker.detectForVideo(image, nextTs(msg.timestampMs))) : null;
      // Far-away hands: the zoomed-in crop.
      const rect = planner.rect;
      let zoomed: HandFrame[] = [];
      if (rect) {
        loadZoom();
        if (zoomLm) {
          const canvas = cropOf(image, rect, width, height, cropPixels(rect, width), 'zoom');
          if (canvas) zoomed = toHandFrames(zoomLm.detectForVideo(canvas, nextZoomTs(msg.timestampMs))).map((h) => fromCrop(h, rect));
        }
      }
      let hands = mergeHands(full ?? [], zoomed);
      const detectionMs = performance.now() - t0;
      // Lost hands: search where they should be (not while the far-hands zoom runs; it has its own crop).
      let refindInfo: { crops: number; found: number; ms: number } | undefined;
      if (!rect && full !== null) {
        const rects = crops.refind ? refind.plan(msg.timestampMs, full, aspect) : [];
        // A hand the pose shows but nobody has found (fresh pose results only).
        const seeds = crops.seeds ? refind.seeds(freshPoses, full, rects, aspect, REFIND.maxCrops - rects.length) : [];
        if ((rects.length || seeds.length) && refindLm) {
          const r0 = performance.now();
          const found: HandFrame[] = [];
          for (const [r, source] of [...rects.map((r) => [r, 'refind'] as const), ...seeds.map((r) => [r, 'seed'] as const)]) {
            const canvas = cropOf(image, r, width, height, REFIND.px, 'refind');
            if (!canvas) continue;
            for (const h of toHandFrames(refindLm.detect(canvas))) found.push(fromRefindCrop(h, r, source));
          }
          const before = hands.length;
          hands = addRefound(hands, found, aspect);
          refindInfo = { crops: rects.length + seeds.length, found: hands.length - before, ms: performance.now() - r0 };
        }
      }
      refind.update(msg.timestampMs, hands, aspect);
      planner.update(msg.timestampMs, full, zoomed, freshPoses, aspect);
      freshPoses = null;
      const out: FromWorker = { type: 'result', id: msg.id, hands, detectionMs, zoom: rect, fullFrame: runFull, workerMs: performance.now() - w0 };
      if (refindInfo) out.refind = refindInfo;
      post(out);
    } catch (err) {
      post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      msg.image.close();
    }
  } else if (msg.type === 'poses') {
    freshPoses = msg.poses;
  } else if (msg.type === 'max-hands') {
    try {
      await landmarker?.setOptions({ numHands: msg.maxHands });
    } catch (err) {
      console.warn('Could not change the number of hands tracked.', err);
    }
  } else if (msg.type === 'close') {
    // close() can throw in Firefox (mediapipe issue #6433); the worker is closing anyway.
    for (const lm of [landmarker, zoomLm, refindLm]) {
      try {
        lm?.close();
      } catch (err) {
        console.warn('Could not close a hand landmarker.', err);
      }
    }
    landmarker = null;
    zoomLm = null;
    refindLm = null;
    scope.close();
  }
};
