/**
 * Fingertip jitter in a recording, in millimetres. Pure logic.
 *
 * Jitter is the frame-to-frame wobble that is not part of the movement: for
 * each run of three consecutive frames with the same hand, how far the
 * middle frame's index fingertip is from the midpoint of its neighbours.
 * Image pixels are turned into millimetres using the hand's palm length
 * (wrist to middle knuckle), taken as 90 mm, so it does not depend on the
 * distance to the camera.
 *
 * Only "still" moments count (wrist slower than 1 palm length per second and
 * fingertip slower than 0.5), so real movement is not mistaken for jitter.
 */
import { HandPersistence } from '../../src/tracking/coasting';
import { LM, type HandFrame, type LandmarkFrame } from '../../src/tracking/types';

export const PALM_MM = 90;

export interface JitterResult {
  /** Root mean square jitter of the index fingertip, in mm (null if no still moments). */
  rmsMm: number | null;
  /** Number of still three-frame windows measured. */
  samples: number;
}

/** Palm length (wrist to middle-finger knuckle) in image pixels. */
export function palmLengthPx(hand: HandFrame, width: number, height: number): number {
  const w = hand.landmarks[LM.WRIST]!;
  const m = hand.landmarks[LM.MIDDLE_MCP]!;
  return Math.hypot((w.x - m.x) * width, (w.y - m.y) * height);
}

/** `smooth`: run the hands through the app's display filter first, to measure what is shown. */
export function fingertipJitter(frames: readonly LandmarkFrame[], size: { width: number; height: number }, smooth: boolean): JitterResult {
  const hp = new HandPersistence({ smooth, coastMs: 1000, imageSize: () => size });
  // Per hand id: list of { t, hand } for frames where it was tracked.
  const series = new Map<number, { t: number; hand: HandFrame }[]>();
  for (const f of frames) {
    for (const h of hp.update(f.hands, f.t)) {
      if (h.status !== 'tracked') continue;
      const list = series.get(h.id) ?? [];
      list.push({ t: f.t, hand: h.hand });
      series.set(h.id, list);
    }
  }
  let sum = 0;
  let n = 0;
  const px = (hand: HandFrame, i: number) => {
    const p = hand.landmarks[i]!;
    return { x: p.x * size.width, y: p.y * size.height };
  };
  for (const list of series.values()) {
    for (let i = 1; i + 1 < list.length; i++) {
      const a = list[i - 1]!;
      const b = list[i]!;
      const c = list[i + 1]!;
      // Consecutive frames only (no long gaps).
      if (c.t - a.t > 400) continue;
      const palm = palmLengthPx(b.hand, size.width, size.height);
      if (palm <= 0) continue;
      const wa = px(a.hand, LM.WRIST);
      const wc = px(c.hand, LM.WRIST);
      const wristSpeed = Math.hypot(wc.x - wa.x, wc.y - wa.y) / palm / ((c.t - a.t) / 1000);
      if (wristSpeed > 1) continue;
      // The fingertip itself must be (nearly) still too, so finger movement is not counted.
      const ta = px(a.hand, LM.INDEX_TIP);
      const tc = px(c.hand, LM.INDEX_TIP);
      if (Math.hypot(tc.x - ta.x, tc.y - ta.y) / palm / ((c.t - a.t) / 1000) > 0.5) continue;
      const pa = px(a.hand, LM.INDEX_TIP);
      const pb = px(b.hand, LM.INDEX_TIP);
      const pc = px(c.hand, LM.INDEX_TIP);
      const dev = Math.hypot(pb.x - (pa.x + pc.x) / 2, pb.y - (pa.y + pc.y) / 2);
      const mm = (dev / palm) * PALM_MM;
      sum += mm * mm;
      n++;
    }
  }
  return { rmsMm: n > 0 ? Math.sqrt(sum / n) : null, samples: n };
}
