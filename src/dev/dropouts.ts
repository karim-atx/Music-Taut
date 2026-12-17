/**
 * Counts short hand dropouts in a recording. Pure logic, used by tests and
 * for tuning.
 *
 * A frame has a dropped hand when a hand seen shortly before is not shown in
 * that frame but the same hand (by wrist position) comes back within `gapMs`.
 * A hand that leaves for longer, or for good, is not a dropout.
 *
 * - "before": raw MediaPipe output, no rejection, no coasting.
 * - "after": the app's pipeline: bad frames rejected, and a missing hand still
 *   counts as shown while it is coasting.
 */
import { coastWindowMs } from '../tracking/config';
import { HandPersistence } from '../tracking/coasting';
import type { LandmarkFrame } from '../tracking/types';

export interface DropoutCount {
  frames: number;
  /** Frames where at least one hand is missing but not really gone. */
  droppedFrames: number;
  /** Hand frames rejected as bad (0 when rejection is off). */
  rejectedFrames: number;
}

export function medianFrameIntervalMs(frames: readonly LandmarkFrame[]): number {
  const gaps = frames.slice(1).map((f, i) => f.t - frames[i]!.t).sort((a, b) => a - b);
  return gaps[gaps.length >> 1] ?? 33;
}

export function countDropouts(
  frames: readonly LandmarkFrame[],
  mode: { coast: boolean; reject: boolean; size?: { width: number; height: number } },
  gapMs = 1000,
): DropoutCount {
  const size = mode.size ?? { width: 1280, height: 720 };
  // Follow hand identities across gaps of up to `gapMs`.
  const identity = new HandPersistence({ coastMs: gapMs, reject: mode.reject, smooth: false, imageSize: () => size });
  const perFrame = frames.map((f) => identity.update(f.hands, f.t));
  const trackedAt = perFrame.map((hands) => new Set(hands.filter((h) => h.status === 'tracked').map((h) => h.id)));
  const window = mode.coast ? coastWindowMs(medianFrameIntervalMs(frames)) : 0;

  let dropped = 0;
  perFrame.forEach((hands, i) => {
    const isDropped = hands.some((h) => {
      if (h.status !== 'coasting') return false;
      const comesBack = trackedAt.slice(i + 1).some((ids) => ids.has(h.id));
      return comesBack && h.sinceSeenMs > window;
    });
    if (isDropped) dropped++;
  });
  return { frames: frames.length, droppedFrames: dropped, rejectedFrames: identity.rejectedFrames };
}
