/**
 * Offline verdict on every detection in a recording: a real hand or a
 * phantom (recognition audit Round 2). Recordings have no video, so the
 * verdict uses evidence that does not depend on the tracker:
 * - `tiny`: smaller than `tinyShare` of the recording's median full-frame
 *   hand (not in "far" steps) (a person's hands at play distance are about the same size; the
 *   phantoms in the Round 2 recordings were 0.03–0.06 of the image height
 *   against 0.15–0.35 for real hands);
 * - `pose`: a pose result within `poseMs` sees the person's hands, and the
 *   detection is far from all of them (palm centre more than
 *   max(`poseMin`, 1 hand size) from every pose hand area and wrist);
 * - `copy`: a smaller box mostly inside a bigger detection of the same frame.
 * Full-frame phantoms on frames without a pose result and of normal size
 * cannot be told from real hands here: the counts are a lower bound.
 */
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import type { HandFrame, LandmarkFrame, PoseFrame } from '../../src/tracking/types';

export type PhantomReason = 'tiny' | 'pose' | 'copy';
export interface Verdict {
  phantom: boolean;
  reason: PhantomReason | null;
  size: number;
}

export const JUDGE = { tinyShare: 0.45, poseMs: 200, poseMin: 0.12, copyInside: 0.6, copySize: 0.8 };

/** Hand size in image heights: the larger side of the landmarks' box (x scaled by the aspect ratio). */
export function sizeOf(h: HandFrame, aspect: number): number {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of h.landmarks) {
    x0 = Math.min(x0, p.x);
    x1 = Math.max(x1, p.x);
    y0 = Math.min(y0, p.y);
    y1 = Math.max(y1, p.y);
  }
  return Math.max((x1 - x0) * aspect, y1 - y0);
}

function centre(h: HandFrame): { x: number; y: number } {
  const ids = [0, 5, 9, 13, 17];
  return { x: ids.reduce((s, i) => s + h.landmarks[i]!.x, 0) / 5, y: ids.reduce((s, i) => s + h.landmarks[i]!.y, 0) / 5 };
}

function inside(a: HandFrame, b: HandFrame): number {
  const bx = b.landmarks.map((p) => p.x);
  const by = b.landmarks.map((p) => p.y);
  const ax = a.landmarks.map((p) => p.x);
  const ay = a.landmarks.map((p) => p.y);
  const B = { x0: Math.min(...bx), x1: Math.max(...bx), y0: Math.min(...by), y1: Math.max(...by) };
  const A = { x0: Math.min(...ax), x1: Math.max(...ax), y0: Math.min(...ay), y1: Math.max(...ay) };
  const area = (B.x1 - B.x0) * (B.y1 - B.y0);
  if (!(area > 0)) return 0;
  const ix = Math.max(0, Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0));
  const iy = Math.max(0, Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0));
  return (ix * iy) / area;
}

/** The pose result nearest in time to each frame (within JUDGE.poseMs), or null. */
function posesNear(frames: readonly LandmarkFrame[]): (readonly PoseFrame[] | null)[] {
  const at = frames.map((f, i) => (f.poses ? i : -1)).filter((i) => i >= 0);
  let k = 0;
  return frames.map((f) => {
    while (k + 1 < at.length && Math.abs(frames[at[k + 1]!]!.t - f.t) <= Math.abs(frames[at[k]!]!.t - f.t)) k++;
    const j = at[k];
    return j !== undefined && Math.abs(frames[j]!.t - f.t) <= JUDGE.poseMs ? frames[j]!.poses! : null;
  });
}

const cache = new WeakMap<LandmarkRecording, Map<HandFrame, Verdict>>();

/** Verdicts for every detection of the recording (keyed by the detection object). */
export function judge(rec: LandmarkRecording): Map<HandFrame, Verdict> {
  const hit = cache.get(rec);
  if (hit) return hit;
  const aspect = rec.source.width / rec.source.height;
  const fullSizes = rec.frames.flatMap((f) => f.hands.filter((h) => !h.source).map((h) => sizeOf(h, aspect))).sort((a, b) => a - b);
  const median = fullSizes[Math.floor(fullSizes.length / 2)] ?? 0.2;
  const near = posesNear(rec.frames);
  const out = new Map<HandFrame, Verdict>();
  rec.frames.forEach((f, i) => {
    for (const h of f.hands) {
      const size = sizeOf(h, aspect);
      let reason: PhantomReason | null = null;
      // Far-away steps (old pinch test): real hands are small there.
      if (size < JUDGE.tinyShare * median && !f.label?.far) reason = 'tiny';
      if (!reason && f.hands.some((o) => o !== h && sizeOf(o, aspect) > size / JUDGE.copySize && inside(o, h) >= JUDGE.copyInside)) reason = 'copy';
      const poses = near[i];
      if (!reason && poses) {
        const c = centre(h);
        const w = h.landmarks[0]!;
        const reach = Math.max(JUDGE.poseMin, size);
        let any = false;
        let close = false;
        for (const p of poses) {
          for (const q of p.hands ?? []) {
            if (!q) continue;
            any = true;
            if (Math.hypot((c.x - q.x) * aspect, c.y - q.y) <= reach) close = true;
          }
          for (const q of p.wrists) {
            if (!q) continue;
            any = true;
            if (Math.hypot((w.x - q.x) * aspect, w.y - q.y) <= reach) close = true;
          }
        }
        if (any && !close) reason = 'pose';
      }
      out.set(h, { phantom: reason !== null, reason, size });
    }
  });
  cache.set(rec, out);
  return out;
}
