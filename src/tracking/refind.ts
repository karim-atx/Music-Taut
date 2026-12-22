/**
 * Re-finding a lost hand where it should be (Round 1.5). Pure logic, run in
 * the detection worker.
 *
 * MediaPipe follows a hand by cropping around its previous-frame landmarks.
 * When the hand turns to an angle its landmark model is unsure of (back of
 * the hand, edge-on) or moves faster than the crop, it is dropped. It is
 * then found again only by the whole-frame palm detector. That detector sees
 * the frame shrunk to 192×192 pixels and is weak on the back of the hand and
 * edge-on views, so a dropped hand could stay lost for many frames.
 *
 * This planner remembers every hand from the last results: palm centre, size
 * and velocity. When the full frame misses a hand seen within `windowMs`, it
 * plans a square crop around where that hand should be now. The worker runs
 * a single-image (IMAGE mode, no tracking state) hand landmarker on that
 * crop, scaled to `px` pixels. The palm detector then sees the hand several
 * times larger. A hand found in the crop is mapped back to the full image and
 * marked `source: 'refind'`.
 *
 * The same crop keeps following a hand the full frame cannot hold (for example
 * the back of the hand), because every frame where the crop finds it counts as
 * seeing it again.
 *
 * Seeds from the pose (`seeds`): a hand the hand tracker has not found at all
 * (it came into view at a hard angle) can still be where the pose shows a
 * hand, from the arm's wrist, pinky, index and thumb points, whichever way
 * the palm faces. On a frame with a fresh pose result, such a hand area with
 * no hand near it gets a crop too (marked `source: 'seed'`). This stands in
 * for a second hand detector: no dedicated hand detector with permissive
 * code, weights and training data was found (PLAN.md, Latency and
 * performance: every angle).
 */
import type { ZoomRect } from './zoom';
import { squareRect } from './zoom';
import { LM, type HandFrame, type PoseFrame } from './types';

export const REFIND = {
  /** Look for a hand that was seen within this long, ms (as the fast-move coasting window). */
  windowMs: 650,
  /** At most this many crops per frame (each costs one palm detection and one landmark run). */
  maxCrops: 2,
  /** Crop side, in hand sizes (the hand's larger image extent). */
  sideHands: 2.4,
  /** The crop also grows by the distance the hand may have travelled since it was seen, times this. */
  travelGrow: 1,
  /** Crop side limits, as a share of the image height. */
  minSide: 0.22,
  maxSide: 0.8,
  /** Predicted travel follows the last velocity, decaying with this time constant, ms (as coasting). */
  decayMs: 100,
  /** A detected hand whose palm centre is within this many hand sizes of a remembered one is that hand. */
  sameHand: 0.9,
  /** Crop image size for the landmarker, pixels (MediaPipe scales to 192/224 inside). */
  px: 256,
  /** A crop hand whose palm centre is this close (hand sizes) to a full-frame hand is that hand again: dropped. */
  duplicate: 0.5,
};

export type RefindConfig = typeof REFIND;

interface Known {
  /** Palm centre, image units with x scaled by the aspect ratio. */
  x: number;
  y: number;
  /** Velocity, the same units per ms. */
  vx: number;
  vy: number;
  /** Hand size: the larger image extent, height units. */
  size: number;
  /** When it was last seen, ms. */
  t: number;
}

/** Palm centre (wrist and the four knuckles), with x scaled by the aspect ratio. */
export function palmCentre(h: HandFrame, aspect: number): { x: number; y: number } {
  const ids = [LM.WRIST, LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP];
  let x = 0;
  let y = 0;
  for (const i of ids) {
    const p = h.landmarks[i]!;
    x += p.x;
    y += p.y;
  }
  return { x: (x / ids.length) * aspect, y: y / ids.length };
}

/** The hand's larger image extent, height units. */
export function imageSize(h: HandFrame, aspect: number): number {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of h.landmarks) {
    if (p.x < x0) x0 = p.x;
    if (p.x > x1) x1 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.y > y1) y1 = p.y;
  }
  return Math.max((x1 - x0) * aspect, y1 - y0);
}

export class RefindPlanner {
  private known: Known[] = [];

  constructor(private readonly cfg: RefindConfig = REFIND) {}

  /** Hands remembered right now (for tests and the readout). */
  get remembered(): number {
    return this.known.length;
  }

  /**
   * Crops to search on frame `t`, after the full frame found `full`: one per
   * remembered hand that the full frame missed (closest-to-seen first),
   * at most `maxCrops`.
   */
  plan(t: number, full: readonly HandFrame[], aspect: number): ZoomRect[] {
    const c = this.cfg;
    this.known = this.known.filter((k) => t - k.t <= c.windowMs && t >= k.t);
    const found = full.map((h) => ({ ...palmCentre(h, aspect), size: imageSize(h, aspect) }));
    const missing = this.known.filter((k) => !found.some((f) => Math.hypot(f.x - k.x, f.y - k.y) <= c.sameHand * Math.max(k.size, f.size)));
    missing.sort((a, b) => b.t - a.t);
    const rects: ZoomRect[] = [];
    for (const k of missing.slice(0, c.maxCrops)) {
      const dt = t - k.t;
      // Decaying velocity: travel = v·τ·(1 − e^(−dt/τ)), at most v·τ.
      const travel = c.decayMs * (1 - Math.exp(-dt / c.decayMs));
      const x = k.x + k.vx * travel;
      const y = k.y + k.vy * travel;
      const moved = Math.hypot(k.vx, k.vy) * travel;
      const side = Math.min(c.maxSide, Math.max(c.minSide, k.size * c.sideHands + moved * c.travelGrow));
      // squareRect takes the side as a share of the image width.
      rects.push(squareRect(x / aspect, y, side / aspect, aspect));
    }
    return rects;
  }

  /**
   * Crops where a fresh pose result shows a hand that no found or searched-for
   * hand is near: at most `room` of them (what is left of maxCrops).
   */
  seeds(poses: readonly PoseFrame[] | null, found: readonly HandFrame[], searched: readonly ZoomRect[], aspect: number, room: number): ZoomRect[] {
    if (!poses || room <= 0) return [];
    const c = this.cfg;
    const near = found.map((h) => ({ ...palmCentre(h, aspect), size: imageSize(h, aspect) }));
    const out: ZoomRect[] = [];
    for (const p of poses) {
      for (const hand of p.hands ?? []) {
        if (!hand || out.length >= room) continue;
        const x = hand.x * aspect;
        const taken = near.some((f) => Math.hypot(f.x - x, f.y - hand.y) <= Math.max(f.size, hand.size)) || [...searched, ...out].some((r) => hand.x >= r.x0 && hand.x <= r.x0 + r.w && hand.y >= r.y0 && hand.y <= r.y0 + r.h);
        if (taken) continue;
        const side = Math.min(c.maxSide, Math.max(c.minSide, hand.size * c.sideHands));
        out.push(squareRect(hand.x, hand.y, side / aspect, aspect));
      }
    }
    return out;
  }

  /** After a frame: remember the hands it ended with (full frame and crops), with their velocity. */
  update(t: number, hands: readonly HandFrame[], aspect: number): void {
    const c = this.cfg;
    const next: Known[] = [];
    const used = new Set<Known>();
    for (const h of hands) {
      const p = palmCentre(h, aspect);
      const size = imageSize(h, aspect);
      if (!(size > 0)) continue;
      let best: Known | null = null;
      let bestD = Infinity;
      for (const k of this.known) {
        if (used.has(k)) continue;
        const d = Math.hypot(p.x - k.x, p.y - k.y);
        if (d < bestD && d <= c.sameHand * 2 * Math.max(k.size, size)) {
          best = k;
          bestD = d;
        }
      }
      let vx = 0;
      let vy = 0;
      if (best && t > best.t) {
        used.add(best);
        const dt = t - best.t;
        vx = (p.x - best.x) / dt;
        vy = (p.y - best.y) / dt;
      }
      next.push({ x: p.x, y: p.y, vx, vy, size, t });
    }
    // Hands not seen on this frame are kept (until windowMs) so they can be searched for.
    for (const k of this.known) if (!used.has(k) && t - k.t <= c.windowMs) next.push(k);
    this.known = next;
  }

  reset(): void {
    this.known = [];
  }
}

/** Maps a hand found in a crop back to the full image (like the far-hands zoom), marked as re-found or seeded. */
export function fromRefindCrop(hand: HandFrame, r: ZoomRect, source: 'refind' | 'seed' = 'refind'): HandFrame {
  return {
    landmarks: hand.landmarks.map((p) => ({ x: r.x0 + p.x * r.w, y: r.y0 + p.y * r.h, z: p.z * r.w })),
    worldLandmarks: hand.worldLandmarks,
    handedness: hand.handedness,
    source,
  };
}

/**
 * Adds crop hands to the full-frame hands, dropping any crop hand that is a
 * full-frame hand again, or another crop's hand (two crops can overlap).
 */
export function addRefound(full: readonly HandFrame[], refound: readonly HandFrame[], aspect: number, cfg: RefindConfig = REFIND): HandFrame[] {
  const out = [...full];
  for (const h of refound) {
    const p = palmCentre(h, aspect);
    const size = imageSize(h, aspect);
    const dup = out.some((o) => {
      const q = palmCentre(o, aspect);
      return Math.hypot(p.x - q.x, p.y - q.y) <= cfg.duplicate * Math.max(size, imageSize(o, aspect));
    });
    if (!dup) out.push(h);
  }
  return out;
}
