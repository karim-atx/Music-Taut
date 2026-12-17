/**
 * Counts short hand dropouts in a recording. Pure logic, used by tests and
 * for tuning coasting.
 *
 * A frame has a dropped hand when a hand seen shortly before is missing in
 * that frame and comes back (same hand, by wrist position) within `gapMs`.
 * A hand that leaves for longer, or for good, is not a dropout.
 *
 * With `coastMs` > 0, a dropped hand still counts as shown (so the frame is
 * not dropped) while it is within `coastMs` of its last detection, as the
 * app shows it with coasting.
 */
import { HandPersistence } from '../tracking/coasting';
import type { LandmarkFrame } from '../tracking/types';

export interface DropoutCount {
  /** Frames in the recording. */
  frames: number;
  /** Frames where at least one hand is missing but not really gone. */
  droppedFrames: number;
}

export function countDropouts(frames: readonly LandmarkFrame[], coastMs: number, gapMs = 1000): DropoutCount {
  // Follow hand identities across gaps of up to `gapMs`.
  const identity = new HandPersistence({ coastMs: gapMs });
  const perFrame = frames.map((f) => identity.update(f.hands, f.t));
  const trackedAt = perFrame.map((hands) => new Set(hands.filter((h) => h.status === 'tracked').map((h) => h.id)));

  let dropped = 0;
  perFrame.forEach((hands, i) => {
    const isDropped = hands.some((h) => {
      if (h.status !== 'coasting') return false;
      // Only a dropout if the same hand is detected again later.
      const comesBack = trackedAt.slice(i + 1).some((ids) => ids.has(h.id));
      if (!comesBack) return false;
      return h.sinceSeenMs > coastMs;
    });
    if (isDropped) dropped++;
  });
  return { frames: frames.length, droppedFrames: dropped };
}
