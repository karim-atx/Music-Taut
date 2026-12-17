/**
 * Creates the MediaPipe Hand Landmarker. Shared by the detection worker and
 * the main-thread fallback. Model and wasm come from this site's public/
 * folder; nothing is loaded from a CDN.
 */
import { FilesetResolver, HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import type { Delegate } from './workerProtocol';
import type { HandFrame } from './types';

const base = import.meta.env.BASE_URL;

/**
 * Confidence thresholds (MediaPipe default 0.5 each). Lower values keep hands
 * that are close to the camera, partly cut off or blurred by fast motion.
 * Below ~0.3 false hands start to appear; the fake-camera e2e test checks
 * that a scene with no hands still gives none.
 */
export const HAND_CONFIDENCE = {
  minHandDetectionConfidence: 0.35,
  minHandPresenceConfidence: 0.35,
  minTrackingConfidence: 0.35,
} as const;

/**
 * `useModule`: the worker is an ES module worker, where MediaPipe loads its
 * wasm glue with import(), so it needs the ES-module build of that file.
 */
async function create(delegate: Delegate, useModule: boolean): Promise<HandLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(`${base}wasm`, useModule);
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${base}models/hand_landmarker.task`, delegate },
    runningMode: 'VIDEO',
    numHands: 2,
    ...HAND_CONFIDENCE,
  });
}

/** Tries the GPU delegate first and falls back to CPU. */
export async function createLandmarker(useModule: boolean): Promise<{ landmarker: HandLandmarker; delegate: Delegate }> {
  try {
    return { landmarker: await create('GPU', useModule), delegate: 'GPU' };
  } catch (err) {
    console.warn('GPU hand tracking unavailable, using CPU.', err);
    return { landmarker: await create('CPU', useModule), delegate: 'CPU' };
  }
}

export function toHandFrames(result: HandLandmarkerResult): HandFrame[] {
  return result.landmarks.map((lms, i) => {
    const cat = result.handedness[i]?.[0];
    return {
      landmarks: lms.map(({ x, y, z }) => ({ x, y, z })),
      worldLandmarks: (result.worldLandmarks[i] ?? []).map(({ x, y, z }) => ({ x, y, z })),
      handedness: { label: cat?.categoryName ?? '', score: cat?.score ?? 0 },
    };
  });
}

/** MediaPipe needs strictly increasing timestamps in VIDEO mode. */
export function increasingTimestamps(): (ts: number) => number {
  let last = -1;
  return (ts) => {
    last = Math.max(ts, last + 1);
    return last;
  };
}
