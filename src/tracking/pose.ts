/**
 * MediaPipe Pose Landmarker (lite model), used to tell whose hands are whose
 * (and whether more than one person is on camera at all), and to find a
 * far-away person whose hands need the zoomed-in crop (zoom.ts). Model and wasm come from this
 * site's public/ folder, like the hand model.
 */
import { PoseLandmarker, type PoseLandmarkerResult } from '@mediapipe/tasks-vision';
import { modelBytes, wasmFiles, whenLoaded } from './files';
import type { Delegate, PoseFrame } from './workerProtocol';

const VISIBLE = 0.3;

async function create(model: Promise<Uint8Array>, delegate: Delegate, useModule: boolean): Promise<PoseLandmarker> {
  return PoseLandmarker.createFromOptions(wasmFiles(useModule), {
    baseOptions: { modelAssetBuffer: whenLoaded(model), delegate },
    runningMode: 'VIDEO',
    // Up to 3 people (6 hands).
    numPoses: 3,
  });
}

export async function createPoseLandmarker(useModule: boolean): Promise<PoseLandmarker> {
  const model = modelBytes('pose_landmarker_lite');
  try {
    return await create(model, 'GPU', useModule);
  } catch {
    return create(model, 'CPU', useModule);
  }
}

/**
 * One hand's area from the pose: the centre of its visible wrist, pinky,
 * index and thumb points, pushed a little past the wrist towards the fingers
 * (the pose's hand points sit at the knuckles), and a size from their spread
 * or, when they bunch up, half the shoulder width. Height units for the size,
 * as image coordinates for the centre. Null without a visible wrist.
 */
export function poseHand(lms: readonly { x: number; y: number; visibility?: number }[], ids: readonly number[], shoulders?: number): { x: number; y: number; size: number } | null {
  const pts = ids.map((i) => lms[i]).filter((p): p is { x: number; y: number; visibility?: number } => !!p && (p.visibility ?? 1) >= VISIBLE);
  const wrist = lms[ids[0]!];
  if (!wrist || (wrist.visibility ?? 1) < VISIBLE || pts.length < 2) return null;
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  // Past the knuckles towards the fingertips: the hand's middle is beyond the pose's hand points.
  const x = cx + (cx - wrist.x) * 0.6;
  const y = cy + (cy - wrist.y) * 0.6;
  const spread = Math.max(...pts.map((p) => Math.hypot(p.x - wrist.x, p.y - wrist.y)));
  const size = Math.max(spread * 2.2, (shoulders ?? 0) * 0.5, 0.06);
  return { x, y, size };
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
    frame.hands = [poseHand(lms, [15, 17, 19, 21], frame.shoulderWidth), poseHand(lms, [16, 18, 20, 22], frame.shoulderWidth)];
    return frame;
  });
}
