/// <reference lib="webworker" />
/**
 * Hand detection worker: runs MediaPipe off the main thread, so drawing and
 * sound never wait for it (PLAN.md, Tech stack: Threading). When asked, it
 * also runs the Pose Landmarker on the same frame (only while more than 2
 * hands are in view, at ~5 fps), loading that model the first time.
 */
import { installNetworkGuard } from './networkGuard';
import { createLandmarker, increasingTimestamps, toHandFrames, warmUp } from './landmarker';
import { createPoseLandmarker, toPoseFrames } from './pose';
import type { FromWorker, PoseFrame, ToWorker } from './workerProtocol';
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
    try {
      const t0 = performance.now();
      const made = await createLandmarker(true, msg.maxHands);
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
      const t0 = performance.now();
      const result = landmarker.detectForVideo(msg.image, nextTs(msg.timestampMs));
      const detectionMs = performance.now() - t0;
      const out: FromWorker = { type: 'result', id: msg.id, hands: toHandFrames(result), detectionMs };
      if (msg.pose) {
        loadPose();
        if (pose) {
          const p0 = performance.now();
          const poses: PoseFrame[] = toPoseFrames(pose.detectForVideo(msg.image, nextPoseTs(msg.timestampMs)));
          out.poses = poses;
          out.poseMs = performance.now() - p0;
        } else if (poseFailed) out.poseError = poseFailed;
      }
      post(out);
    } catch (err) {
      post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      msg.image.close();
    }
  } else if (msg.type === 'close') {
    landmarker?.close();
    pose?.close();
    landmarker = null;
    pose = null;
    scope.close();
  }
};
