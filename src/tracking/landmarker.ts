/**
 * Creates the MediaPipe Hand Landmarker. Shared by the detection worker and
 * the main-thread fallback. Model and wasm come from this site's public/
 * folder; nothing is loaded from a CDN.
 */
import { HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import type { Delegate } from './workerProtocol';
import { TRACKING } from './config';
import { modelBytes, wasmFiles, whenLoaded } from './files';
import type { HandFrame } from './types';

/** Confidence thresholds: see TRACKING.confidence in config.ts. */
export const HAND_CONFIDENCE = TRACKING.confidence;

/**
 * `useModule`: the worker is an ES module worker, where MediaPipe loads its
 * wasm glue with import(), so it needs the ES-module build of that file.
 */
async function create(model: Promise<Uint8Array>, delegate: Delegate, useModule: boolean, maxHands: number, confidence: typeof HAND_CONFIDENCE, runningMode: 'VIDEO' | 'IMAGE'): Promise<HandLandmarker> {
  return HandLandmarker.createFromOptions(wasmFiles(useModule), {
    baseOptions: { modelAssetBuffer: whenLoaded(model), delegate },
    runningMode,
    numHands: maxHands,
    ...confidence,
  });
}

/**
 * Tries the GPU delegate first and falls back to CPU (`cpuOnly`: CPU straight
 * away, for the dev A/B `?delegate=cpu`). `runningMode` 'IMAGE' makes a
 * landmarker with no frame-to-frame tracking (for re-find crops, which move
 * every frame).
 */
export async function createLandmarker(
  useModule: boolean,
  maxHands = TRACKING.maxHands,
  confidence = HAND_CONFIDENCE,
  cpuOnly = false,
  runningMode: 'VIDEO' | 'IMAGE' = 'VIDEO',
): Promise<{ landmarker: HandLandmarker; delegate: Delegate }> {
  const model = modelBytes('hand_landmarker');
  if (cpuOnly) return { landmarker: await create(model, 'CPU', useModule, maxHands, confidence, runningMode), delegate: 'CPU' };
  try {
    return { landmarker: await create(model, 'GPU', useModule, maxHands, confidence, runningMode), delegate: 'GPU' };
  } catch (err) {
    console.warn('GPU hand tracking unavailable, using CPU.', err);
    return { landmarker: await create(model, 'CPU', useModule, maxHands, confidence, runningMode), delegate: 'CPU' };
  }
}

/**
 * Runs one detection on a blank frame, so the first real camera frame does
 * not pay for loading the model onto the GPU and compiling its shaders.
 * Returns the time it took, in ms.
 */
export function warmUp(landmarker: HandLandmarker, timestampMs: number): number {
  const t0 = performance.now();
  const canvas = new OffscreenCanvas(640, 480);
  const c = canvas.getContext('2d');
  if (c) {
    c.fillStyle = '#404040';
    c.fillRect(0, 0, 640, 480);
  }
  const image = canvas.transferToImageBitmap();
  try {
    landmarker.detectForVideo(image, timestampMs);
  } finally {
    image.close();
  }
  return performance.now() - t0;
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
