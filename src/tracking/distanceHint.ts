/**
 * "Move your hand back a little" hint. Pure logic: no DOM.
 *
 * MediaPipe loses hands that fill most of the image or are cut off at its
 * edges. When a detected hand's bounding box covers more than ~60% of the
 * frame, or several of its landmarks sit at the frame edge, Taut shows a
 * friendly hint. Small delays on both sides stop it flickering.
 *
 * At low frame rates the tracker often loses a hand before it gets that big.
 * So the hint also shows:
 * - at once, when a hand is lost right after it was large (over ~35% of the
 *   frame) or touching the frame edge, and
 * - when a hand is both large (over ~35%) and touching the edge.
 *
 * Round 3 (QA-1 F5): "large" is now the hand box's longer side as a share of
 * the image's shorter side (as the rest of tracking measures hand size):
 * over 50% shows the hint (a hand that big is lost often and, once lost
 * close up, is not found again), and a hand lost at over 40%, or while
 * touching the edge, shows it at once. Tracking works best at 25–45%.
 *
 * QA round 2 (vision finding 4): the edge rules fired for any hand cut off by
 * the edge, whatever its size, so a normal-size hand resting at the bottom of
 * a phone image showed "move back" 30–55% of the time. A hand at the edge
 * now counts only when it is also big (`edgeSideShare`): a small hand at the
 * edge is leaving the frame or resting, not too close.
 */
import { handSize } from './zoom';
import type { HandFrame } from './types';

export interface DistanceHintOptions {
  /** Bounding-box area, as a share of the frame, above which a hand is too close. */
  maxAreaShare: number;
  /** A landmark this close to an edge (normalised units), or beyond it, is "at the edge". */
  edgeMargin: number;
  /** This many landmarks at the edge count as cut off. */
  minEdgeLandmarks: number;
  /** The condition must hold this long before the hint shows, in ms. */
  showAfterMs: number;
  /** The hint stays this long after the condition clears, in ms. */
  hideAfterMs: number;
  /** "Large": more than this share of the frame (used with the edge rule and for lost hands). */
  lostAreaShare: number;
  /** "Touching the edge": at least this many landmarks at the edge. */
  lostEdgeLandmarks: number;
  /** Too close: the hand box's longer side over this share of the image's shorter side. */
  maxSideShare: number;
  /** A hand lost while its longer side was over this share shows the hint at once; with 2+ edge landmarks, so does a hand this big. */
  lostSideShare: number;
  /** The edge rules count a hand only when its longer side is over this share too. */
  edgeSideShare: number;
}

export const DEFAULT_DISTANCE_HINT: DistanceHintOptions = {
  maxAreaShare: 0.6,
  edgeMargin: 0.02,
  minEdgeLandmarks: 4,
  showAfterMs: 250,
  hideAfterMs: 1000,
  lostAreaShare: 0.35,
  lostEdgeLandmarks: 2,
  maxSideShare: 0.5,
  lostSideShare: 0.4,
  edgeSideShare: 0.35,
};

/** The hand box's longer side as a share of the image's shorter side (`aspect`: width / height). */
export function sideShare(hand: HandFrame, aspect: number): number {
  return handSize(hand, aspect) / Math.min(1, aspect);
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Share of the frame (0..1) covered by the hand's bounding box, clipped to the frame. */
export function handAreaShare(hand: HandFrame): number {
  if (hand.landmarks.length === 0) return 0;
  const xs = hand.landmarks.map((p) => clamp01(p.x));
  const ys = hand.landmarks.map((p) => clamp01(p.y));
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

/** Landmarks at or beyond the frame edge. */
export function edgeLandmarkCount(hand: HandFrame, margin = DEFAULT_DISTANCE_HINT.edgeMargin): number {
  return hand.landmarks.filter((p) => p.x <= margin || p.x >= 1 - margin || p.y <= margin || p.y >= 1 - margin).length;
}

/** True if this hand is too close to the camera or cut off by the frame edge. */
export function isTooClose(hand: HandFrame, opts: DistanceHintOptions = DEFAULT_DISTANCE_HINT, aspect = 16 / 9): boolean {
  const area = handAreaShare(hand);
  const side = sideShare(hand, aspect);
  const edges = edgeLandmarkCount(hand, opts.edgeMargin);
  return (
    area > opts.maxAreaShare ||
    side > opts.maxSideShare ||
    (side > opts.edgeSideShare && edges >= opts.minEdgeLandmarks) ||
    ((area > opts.lostAreaShare || side > opts.lostSideShare) && edges >= opts.lostEdgeLandmarks)
  );
}

export class DistanceHint {
  private readonly opts: DistanceHintOptions;
  private since: number | null = null;
  private clearSince: number | null = null;
  private shown = false;

  constructor(options: Partial<DistanceHintOptions> = {}) {
    this.opts = { ...DEFAULT_DISTANCE_HINT, ...options };
  }

  get visible(): boolean {
    return this.shown;
  }

  reset(): void {
    this.since = null;
    this.clearSince = null;
    this.shown = false;
  }

  /**
   * Feed the detected hands of each camera frame, and the hands that were just
   * lost (from HandPersistence.justLost). Returns whether the hint should show.
   */
  update(hands: readonly HandFrame[], nowMs: number, justLost: readonly HandFrame[] = [], aspect = 16 / 9): boolean {
    const lostWhileClose = justLost.some((h) => {
      const side = sideShare(h, aspect);
      return (
        handAreaShare(h) > this.opts.lostAreaShare ||
        side > this.opts.lostSideShare ||
        (side > this.opts.edgeSideShare && edgeLandmarkCount(h, this.opts.edgeMargin) >= this.opts.lostEdgeLandmarks)
      );
    });
    if (lostWhileClose) {
      this.shown = true;
      this.since = null;
      this.clearSince = nowMs;
      return true;
    }
    const close = hands.some((h) => isTooClose(h, this.opts, aspect));
    if (close) {
      this.clearSince = null;
      this.since ??= nowMs;
      if (nowMs - this.since >= this.opts.showAfterMs) this.shown = true;
    } else {
      this.since = null;
      if (this.shown) {
        this.clearSince ??= nowMs;
        if (nowMs - this.clearSince >= this.opts.hideAfterMs) {
          this.shown = false;
          this.clearSince = null;
        }
      }
    }
    return this.shown;
  }
}
