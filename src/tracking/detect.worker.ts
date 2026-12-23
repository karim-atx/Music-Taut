/// <reference lib="webworker" />
/**
 * Hand detection worker: runs MediaPipe off the main thread, so drawing and
 * sound never wait for it (PLAN.md, Tech stack: Threading). Pose has its own
 * worker (pose.worker.ts), so it never holds up hands.
 *
 * The main thread sets how many hands to look for: 2 for one person, so
 * MediaPipe keeps following both hands from frame to frame and skips its palm
 * detector; more once a second body is seen.
 */
import { installNetworkGuard } from './networkGuard';
import { createLandmarker, increasingTimestamps, toHandFrames, warmUp } from './landmarker';
import type { FromWorker, ToWorker } from './workerProtocol';
import type { HandLandmarker } from '@mediapipe/tasks-vision';

installNetworkGuard();

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (msg: FromWorker) => scope.postMessage(msg);
const nextTs = increasingTimestamps();
let landmarker: HandLandmarker | null = null;

scope.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    try {
      const t0 = performance.now();
      const made = await createLandmarker(msg.maxHands, msg.cpuOnly);
      landmarker = made.landmarker;
      const loadMs = performance.now() - t0;
      post({ type: 'ready', delegate: made.delegate, loadMs, warmupMs: warmUp(landmarker, nextTs(0)) });
    } catch (err) {
      post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  } else if (msg.type === 'frame') {
    const t0 = performance.now();
    try {
      if (!landmarker) throw new Error('Hand tracking is not ready');
      const hands = toHandFrames(landmarker.detectForVideo(msg.image, nextTs(msg.timestampMs)));
      post({ type: 'result', id: msg.id, hands, detectionMs: performance.now() - t0 });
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
    // close() can throw in Firefox (mediapipe issue #6433); the worker is closing anyway.
    try {
      landmarker?.close();
    } catch (err) {
      console.warn('Could not close the hand landmarker.', err);
    }
    landmarker = null;
    scope.close();
  }
};
