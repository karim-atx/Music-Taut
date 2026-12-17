/**
 * MediaPipe Hand Landmarker adapter. Model and wasm are served from this
 * site's own public/ folder; nothing is loaded from a CDN.
 */
import { FilesetResolver, HandLandmarker, type HandLandmarkerResult } from '@mediapipe/tasks-vision';
import type { HandFrame } from './types';

export interface Tracker {
  /** 'GPU' or 'CPU': which delegate actually loaded. */
  delegate: 'GPU' | 'CPU';
  detect(video: HTMLVideoElement, timestampMs: number): HandFrame[];
  close(): void;
}

const base = import.meta.env.BASE_URL;

async function create(delegate: 'GPU' | 'CPU'): Promise<HandLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(`${base}wasm`);
  return HandLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${base}models/hand_landmarker.task`, delegate },
    runningMode: 'VIDEO',
    numHands: 2,
  });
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

export async function createTracker(): Promise<Tracker> {
  let landmarker: HandLandmarker;
  let delegate: 'GPU' | 'CPU' = 'GPU';
  try {
    landmarker = await create('GPU');
  } catch (err) {
    console.warn('GPU hand tracking unavailable, using CPU.', err);
    delegate = 'CPU';
    landmarker = await create('CPU');
  }
  let lastTs = -1;
  return {
    delegate,
    detect(video, timestampMs) {
      // MediaPipe needs strictly increasing timestamps in VIDEO mode.
      const ts = Math.max(timestampMs, lastTs + 1);
      lastTs = ts;
      return toHandFrames(landmarker.detectForVideo(video, ts));
    },
    close() {
      landmarker.close();
    },
  };
}
