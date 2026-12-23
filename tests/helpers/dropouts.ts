/**
 * Counts short hand dropouts in a recording. Pure logic.
 *
 * A frame has a dropped hand when a hand seen shortly before is not shown in
 * that frame but the same hand (by wrist position) comes back within `gapMs`.
 * A hand that leaves for longer, or for good, is not a dropout.
 *
 * `coast` false: raw MediaPipe output; true: a missing hand still counts as shown while it is coasting.
 */
import { coastWindowMs } from '../../src/tracking/config';
import { HandPersistence } from '../../src/tracking/coasting';
import type { LandmarkFrame } from '../../src/tracking/types';

function medianFrameIntervalMs(frames: readonly LandmarkFrame[]): number {
  const gaps = frames.slice(1).map((f, i) => f.t - frames[i]!.t).sort((a, b) => a - b);
  return gaps[gaps.length >> 1] ?? 33;
}

/** Frames where at least one hand is missing but not really gone. */
export function countDropouts(frames: readonly LandmarkFrame[], coast: boolean, gapMs = 1000): number {
  // Follow hand identities across gaps of up to `gapMs`.
  const identity = new HandPersistence({ coastMs: gapMs, smooth: false });
  const perFrame = frames.map((f) => identity.update(f.hands, f.t));
  const trackedAt = perFrame.map((hands) => new Set(hands.filter((h) => h.status === 'tracked').map((h) => h.id)));
  const window = coast ? coastWindowMs(medianFrameIntervalMs(frames)) : 0;

  let dropped = 0;
  perFrame.forEach((hands, i) => {
    const isDropped = hands.some((h) => {
      if (h.status !== 'coasting') return false;
      const comesBack = trackedAt.slice(i + 1).some((ids) => ids.has(h.id));
      return comesBack && h.sinceSeenMs > window;
    });
    if (isDropped) dropped++;
  });
  return dropped;
}
