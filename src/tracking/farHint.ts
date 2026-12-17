/**
 * "Come a bit closer" hint (PLAN.md, Tracking: far hands). Pure: no DOM.
 *
 * Shows when the person is too far for hand tracking to work, even with the
 * zoomed-in crop (zoom.ts):
 * - the Pose Landmarker sees a body but no hand has been found for `noHandsMs`; or
 * - every hand found is tiny (under `tinySize` of the frame) for `tinyMs`.
 * It hides once the condition has been false for `hideAfterMs`.
 */
import { handSize } from './zoom';
import type { HandFrame, PoseFrame } from './types';

export const FAR_HINT = {
  noHandsMs: 2000,
  /** A body seen by the pose tracker counts for this long, ms. */
  bodyMs: 2500,
  tinySize: 0.07,
  tinyMs: 1500,
  hideAfterMs: 800,
};

export class FarHint {
  private lastBody = -Infinity;
  private lastHand = -Infinity;
  private tinySince: number | null = null;
  private falseSince: number | null = null;
  private shown = false;

  constructor(private readonly cfg = FAR_HINT) {}

  get visible(): boolean {
    return this.shown;
  }

  update(hands: readonly HandFrame[], poses: readonly PoseFrame[] | null, t: number, aspect: number): boolean {
    if (poses && poses.length) this.lastBody = t;
    // "No hands for 2 s" counts from the first frame, not from the start of time.
    if (hands.length || this.lastHand === -Infinity) this.lastHand = t;
    const tiny = hands.length > 0 && hands.every((h) => handSize(h, aspect) < this.cfg.tinySize);
    if (tiny) this.tinySince ??= t;
    else this.tinySince = null;
    const bodyNoHands = t - this.lastBody < this.cfg.bodyMs && t - this.lastHand >= this.cfg.noHandsMs;
    const want = bodyNoHands || (this.tinySince !== null && t - this.tinySince >= this.cfg.tinyMs);
    if (want) {
      this.shown = true;
      this.falseSince = null;
    } else if (this.shown) {
      this.falseSince ??= t;
      if (t - this.falseSince >= this.cfg.hideAfterMs) this.shown = false;
    }
    return this.shown;
  }

  reset(): void {
    this.lastBody = -Infinity;
    this.lastHand = -Infinity;
    this.tinySince = null;
    this.falseSince = null;
    this.shown = false;
  }
}
