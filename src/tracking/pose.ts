/**
 * MediaPipe Pose Landmarker (lite model), used to tell whose hands are whose
 * (and whether more than one person is on camera at all), and to find a
 * far-away person whose hands need the zoomed-in crop (zoom.ts). Model and wasm come from this
 * site's public/ folder, like the hand model.
 */
import { FilesetResolver, PoseLandmarker, type PoseLandmarkerResult } from '@mediapipe/tasks-vision';
import type { Delegate, PoseFrame } from './workerProtocol';

const base = import.meta.env.BASE_URL;
const VISIBLE = 0.3;

async function create(delegate: Delegate, useModule: boolean): Promise<PoseLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(`${base}wasm`, useModule);
  return PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${base}models/pose_landmarker_lite.task`, delegate },
    runningMode: 'VIDEO',
    // Up to 3 people (6 hands).
    numPoses: 3,
  });
}

export async function createPoseLandmarker(useModule: boolean): Promise<PoseLandmarker> {
  try {
    return await create('GPU', useModule);
  } catch {
    return create('CPU', useModule);
  }
}

export function toPoseFrames(result: PoseLandmarkerResult): PoseFrame[] {
  return result.landmarks.map((lms) => {
    const vis = (i: number) => {
      const p = lms[i];
      return p && (p.visibility ?? 1) >= VISIBLE ? { x: p.x, y: p.y } : null;
    };
    const ls = vis(11);
    const rs = vis(12);
    const shown = lms.filter((p) => (p.visibility ?? 1) >= VISIBLE);
    const pts = shown.length ? shown : lms;
    const centre = ls && rs ? { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 } : (ls ?? rs ?? { x: pts[0]?.x ?? 0.5, y: pts[0]?.y ?? 0.5 });
    const frame: PoseFrame = {
      wrists: [vis(15), vis(16)],
      centre,
      box: {
        x0: Math.min(...pts.map((p) => p.x)),
        y0: Math.min(...pts.map((p) => p.y)),
        x1: Math.max(...pts.map((p) => p.x)),
        y1: Math.max(...pts.map((p) => p.y)),
      },
    };
    if (ls && rs) frame.shoulderWidth = Math.abs(ls.x - rs.x);
    return frame;
  });
}
