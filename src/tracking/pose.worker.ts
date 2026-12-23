/// <reference lib="webworker" />
/**
 * Pose worker (Round 1.5): runs the Pose Landmarker in its own worker, so a
 * pose run never holds up hand tracking. Before, pose ran in the hand worker
 * right after the hands on the same frame: the hand result waited for it and
 * the next camera frames were skipped. On the laptop recording, 101 of the
 * 107 gaps longer than two frames came right after a pose run.
 */
import { setUpMediaPipeWorker } from './workerSetup';
import { createPoseLandmarker, toPoseFrames } from './pose';
import { increasingTimestamps } from './landmarker';
import type { FromPoseWorker, ToPoseWorker } from './workerProtocol';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';

setUpMediaPipeWorker();

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (msg: FromPoseWorker) => scope.postMessage(msg);
const nextTs = increasingTimestamps();
let pose: PoseLandmarker | null = null;
let loading: Promise<void> | null = null;
let failed = '';

function load(): Promise<void> {
  loading ??= createPoseLandmarker(true).then(
    (p) => {
      pose = p;
    },
    (err: unknown) => {
      failed = err instanceof Error ? err.message : String(err);
    },
  );
  return loading;
}

scope.onmessage = async (e: MessageEvent<ToPoseWorker>) => {
  const msg = e.data;
  if (msg.type === 'pose') {
    try {
      await load();
      if (!pose) {
        post({ type: 'pose-result', id: msg.id, poses: null, poseMs: 0, error: failed || 'pose unavailable', loadFailed: true });
        return;
      }
      const t0 = performance.now();
      const poses = toPoseFrames(pose.detectForVideo(msg.image, nextTs(msg.timestampMs)));
      post({ type: 'pose-result', id: msg.id, poses, poseMs: performance.now() - t0 });
    } catch (err) {
      post({ type: 'pose-result', id: msg.id, poses: null, poseMs: 0, error: err instanceof Error ? err.message : String(err) });
    } finally {
      msg.image.close();
    }
  } else if (msg.type === 'close') {
    // close() can throw in Firefox (mediapipe issue #6433).
    try {
      pose?.close();
    } catch (err) {
      console.warn('Could not close the pose landmarker.', err);
    }
    pose = null;
    scope.close();
  }
};
