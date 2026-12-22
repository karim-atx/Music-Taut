/**
 * "Turn your palm a little towards the camera" (PLAN.md, Pinch detection:
 * side-on hint). Pure.
 *
 * Side-on, the fingers often hide the thumb's contact from the tracker, so a
 * real pinch can be missed. A near miss is a pinch attempt that never became
 * a pinch: a finger's score rises to `nearFrom` or more (but no pinch starts),
 * then falls back below `endShare` of its peak (side-on, a resting hand can
 * hover around 0.2, so the end is relative), or stays up for `maxMs` without
 * becoming a pinch. After a timed-out attempt, a new one starts only once the
 * score has dropped below `nearFrom`. After `misses` near misses in a row while
 * the hand is side-on, the hint shows for `showMs`, at most once every
 * `everyMs`. A pinch that does start, or a near miss palm-on or back-on,
 * starts the count over.
 */
import type { PinchState } from './pinch';

export const SIDE_HINT = {
  /** A score this high without a pinch starts a pinch attempt. */
  nearFrom: 0.3,
  /** The attempt ends when the best score falls below this share of its peak (and below nearFrom)… */
  endShare: 0.6,
  /** … or after this long without a pinch, ms. */
  maxMs: 2500,
  /** Near misses in a row, side-on, before the hint shows. */
  misses: 2,
  /** How long the hint shows, ms. */
  showMs: 4000,
  /** At most once in this long, ms (3 minutes). */
  everyMs: 180_000,
};

interface Attempt {
  start: number;
  peak: number;
  /** A pinch started during the attempt. */
  pinched: boolean;
  /** The hand was side-on for most of the attempt. */
  sideFrames: number;
  frames: number;
}

export class SideOnHint {
  private readonly attempts = new Map<number, Attempt | null>();
  private readonly misses = new Map<number, number>();
  /** Hands whose attempt timed out: waiting for the score to drop before a new one. */
  private readonly waiting = new Set<number>();
  private shownAt = -Infinity;

  constructor(private readonly cfg = SIDE_HINT) {}

  /** The main player's tracked hands this frame. Returns true while the hint should show. */
  update(t: number, hands: readonly { id: number; pinch: PinchState }[]): boolean {
    const seen = new Set<number>();
    for (const { id, pinch } of hands) {
      seen.add(id);
      // A hand cut off at the image edge, or with fingers not seen clearly, says nothing about side-on pinching: skip the frame.
      if (pinch.uncertain || pinch.uncertainWhy === 'edge') continue;
      const best = Math.max(...Object.values(pinch.scores));
      let a = this.attempts.get(id) ?? null;
      if (pinch.finger) {
        // A pinch: this attempt (if any) worked; the count starts over.
        if (a) a.pinched = true;
        this.misses.set(id, 0);
      }
      if (best < this.cfg.nearFrom) this.waiting.delete(id);
      if (!a && !pinch.finger && best >= this.cfg.nearFrom && !this.waiting.has(id)) a = { start: t, peak: best, pinched: false, sideFrames: 0, frames: 0 };
      if (a) {
        a.frames++;
        a.peak = Math.max(a.peak, best);
        if (pinch.orientation === 'side') a.sideFrames++;
        const fell = best < Math.min(this.cfg.nearFrom, a.peak * this.cfg.endShare);
        const timedOut = t - a.start >= this.cfg.maxMs;
        if (timedOut && !fell) this.waiting.add(id);
        if ((fell || timedOut) && !pinch.finger) {
          if (!a.pinched) {
            const side = a.sideFrames * 2 >= a.frames;
            const n = side ? (this.misses.get(id) ?? 0) + 1 : 0;
            this.misses.set(id, n);
            if (n >= this.cfg.misses && t - this.shownAt >= this.cfg.everyMs) {
              this.shownAt = t;
              this.misses.set(id, 0);
            }
          }
          a = null;
        }
      }
      this.attempts.set(id, a);
    }
    for (const id of [...this.attempts.keys()]) if (!seen.has(id)) (this.attempts.delete(id), this.misses.delete(id), this.waiting.delete(id));
    return t - this.shownAt < this.cfg.showMs;
  }
}
