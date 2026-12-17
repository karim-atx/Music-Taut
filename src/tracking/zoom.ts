/**
 * Far-away hands: a zoomed-in crop around the person (PLAN.md, Tracking:
 * far hands). Pure: no DOM or camera. The detection worker runs it.
 *
 * MediaPipe's palm detector looks at the whole frame shrunk to 192×192
 * pixels, so a hand far from the camera becomes too small to find. When the
 * Pose Landmarker sees a person who is far away (narrow shoulders) and the
 * full frame has found no hand at all for `emptyMs`, the worker crops a
 * square around that person's wrists and upper body, scales the crop up, and
 * runs a second hand tracker on it (VIDEO mode, so it follows the hands from
 * frame to frame inside the crop). The hands it finds are mapped back to the
 * full image.
 *
 * - The full frame still runs on every frame. Crop hands are used only while
 *   the full frame finds none, and the zoom ends as soon as it finds one.
 *   (Round 2 recordings: skipping full frames made real hands flicker, and a
 *   phantom crop hand kept the zoom on at normal distance.)
 * - The crop stays put while the hands are well inside it (the tracker's
 *   frame-to-frame regions stay valid); it re-centres when a hand nears its
 *   edge.
 * - The zoom ends after `loseMs` without a hand in it.
 */
import type { HandFrame, PoseFrame } from './types';

/** A crop of the camera image, in normalised image units (0..1), square in pixels. */
export interface ZoomRect {
  x0: number;
  y0: number;
  w: number;
  h: number;
}

export const ZOOM = {
  /**
   * A body with shoulders narrower than this share of the frame width is far
   * away. Round 2 recordings: 0.21–0.25 at normal distance on a phone, 0.18–0.20
   * at 1.5–2 m, where hands were still found without the zoom.
   */
  farShoulders: 0.17,
  /** The full frame must find no hand this long before zooming in, ms. */
  emptyMs: 600,
  /** Crop side, in shoulder widths. */
  bodyScale: 3.4,
  /** Crop side limits, as a share of the frame width. */
  sideMin: 0.2,
  sideMax: 0.7,
  /** Run the full frame on every n-th frame while zoomed in (1: always). */
  fullEvery: 1,
  /** The zoom ends after this long without a hand in the crop, ms. */
  loseMs: 1500,
  /** A hand this close to the crop edge (share of the crop) re-centres it. */
  edge: 0.12,
  /** Full-frame hands at least this tall (share of the frame height) mean the person is close enough again. */
  closeEnough: 0.14,
  /** Crop image size for the tracker, pixels: at least this (small crops are scaled up)… */
  minPx: 320,
  /** …and at most this. */
  maxPx: 640,
};

/** Height of a hand's bounding box, as a share of the frame height. */
export function handHeight(hand: HandFrame): number {
  const ys = hand.landmarks.map((p) => p.y);
  return ys.length ? Math.max(...ys) - Math.min(...ys) : 0;
}

/** Size of a hand as a share of the frame: the longer side of its bounding box (x scaled to y by `aspect`). */
export function handSize(hand: HandFrame, aspect: number): number {
  if (!hand.landmarks.length) return 0;
  const xs = hand.landmarks.map((p) => p.x);
  const ys = hand.landmarks.map((p) => p.y);
  return Math.max((Math.max(...xs) - Math.min(...xs)) * aspect, Math.max(...ys) - Math.min(...ys));
}

/** A square (in pixels) crop centred on (cx, cy), `side` wide in normalised x units, kept inside the frame. */
export function squareRect(cx: number, cy: number, side: number, aspect: number): ZoomRect {
  let w = Math.min(1, side);
  let h = w * aspect;
  if (h > 1) {
    w /= h;
    h = 1;
  }
  const x0 = Math.min(1 - w, Math.max(0, cx - w / 2));
  const y0 = Math.min(1 - h, Math.max(0, cy - h / 2));
  return { x0, y0, w, h };
}

/** The crop for a far-away body, or null if the body is not far away. `aspect`: image width / height. */
export function rectForBody(p: PoseFrame, aspect: number, cfg = ZOOM): ZoomRect | null {
  const shoulders = p.shoulderWidth ?? (p.box.x1 - p.box.x0) / 2;
  if (!(shoulders > 0) || shoulders >= cfg.farShoulders) return null;
  const pts = [...p.wrists.filter((w): w is { x: number; y: number } => w !== null), p.centre];
  const xs = pts.map((q) => q.x);
  const ys = pts.map((q) => q.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const spread = Math.max(Math.max(...xs) - Math.min(...xs), (Math.max(...ys) - Math.min(...ys)) / aspect);
  const side = Math.min(cfg.sideMax, Math.max(cfg.sideMin, shoulders * cfg.bodyScale, spread * 1.6));
  return squareRect(cx, cy, side, aspect);
}

/** A hand found in the crop, mapped back to the full image. World landmarks do not change. */
export function fromCrop(hand: HandFrame, r: ZoomRect): HandFrame {
  return {
    landmarks: hand.landmarks.map((p) => ({ x: r.x0 + p.x * r.w, y: r.y0 + p.y * r.h, z: p.z * r.w })),
    worldLandmarks: hand.worldLandmarks,
    handedness: hand.handedness,
    source: 'zoom',
  };
}

/** Full-frame hands; crop hands only when the full frame found none. */
export function mergeHands(full: readonly HandFrame[], zoomed: readonly HandFrame[], minApart = 0.04): HandFrame[] {
  if (full.length) return [...full];
  const out: HandFrame[] = [];
  for (const z of zoomed) {
    const w = z.landmarks[0]!;
    if (!out.some((f) => Math.hypot(f.landmarks[0]!.x - w.x, f.landmarks[0]!.y - w.y) < minApart)) out.push(z);
  }
  return out;
}

/** Crop image size in pixels for a rect of a `width`×`height` frame: square, scaled into [minPx, maxPx]. */
export function cropPixels(r: ZoomRect, width: number, cfg = ZOOM): number {
  return Math.round(Math.min(cfg.maxPx, Math.max(cfg.minPx, r.w * width)));
}

/** Decides, frame by frame, whether to zoom in and where. */
export class ZoomPlanner {
  rect: ZoomRect | null = null;
  private frame = 0;
  private lastFound = -Infinity;
  /** Last time the full frame found a hand. */
  private lastFull = -Infinity;

  constructor(private readonly cfg = ZOOM) {}

  /** Whether the full-frame tracker should run on the next frame. */
  get runFull(): boolean {
    return this.rect === null || this.frame % this.cfg.fullEvery === 0;
  }

  /**
   * After a frame: `full` is the full-frame hands (null if it did not run),
   * `zoomed` the crop hands (already mapped back), `poses` a fresh pose
   * result or null.
   */
  update(t: number, full: readonly HandFrame[] | null, zoomed: readonly HandFrame[], poses: readonly PoseFrame[] | null, aspect: number): ZoomRect | null {
    this.frame++;
    if (full && full.length) this.lastFull = t;
    if (this.rect) {
      if (zoomed.length) {
        this.lastFound = t;
        this.recentre(zoomed, aspect);
      }
      // The full frame finds hands again (the person came closer), or the crop has lost them.
      if ((full !== null && full.length > 0) || t - this.lastFound > this.cfg.loseMs) this.rect = null;
    }
    if (!this.rect && poses && full !== null && full.length === 0 && t - this.lastFull >= this.cfg.emptyMs) {
      // The nearest far-away body (widest shoulders among those that are far).
      const far = poses
        .map((p) => ({ p, r: rectForBody(p, aspect, this.cfg) }))
        .filter((x): x is { p: PoseFrame; r: ZoomRect } => x.r !== null)
        .sort((a, b) => (b.p.shoulderWidth ?? 0) - (a.p.shoulderWidth ?? 0))[0];
      if (far) {
        this.rect = far.r;
        this.lastFound = t;
        this.frame = 1; // the next frame runs the crop only
      }
    }
    return this.rect;
  }

  reset(): void {
    this.rect = null;
    this.frame = 0;
    this.lastFound = -Infinity;
  }

  private recentre(hands: readonly HandFrame[], aspect: number): void {
    const r = this.rect!;
    const xs = hands.flatMap((h) => h.landmarks.map((p) => p.x));
    const ys = hands.flatMap((h) => h.landmarks.map((p) => p.y));
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const ex = this.cfg.edge * r.w;
    const ey = this.cfg.edge * r.h;
    const nearEdge = (r.x0 > 0 && x0 < r.x0 + ex) || (r.x0 + r.w < 1 && x1 > r.x0 + r.w - ex) || (r.y0 > 0 && y0 < r.y0 + ey) || (r.y0 + r.h < 1 && y1 > r.y0 + r.h - ey);
    if (!nearEdge) return;
    const side = Math.min(this.cfg.sideMax, Math.max(r.w, (x1 - x0) * 1.8, ((y1 - y0) / aspect) * 1.8));
    this.rect = squareRect((x0 + x1) / 2, (y0 + y1) / 2, side, aspect);
  }
}
