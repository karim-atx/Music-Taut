/**
 * Drawing hands between detections (Round 1.5). Detection runs 12–14 times a
 * second; the screen draws about 60. Drawn as-is, the skeleton moves in steps
 * and trails behind the hand. This predicts each hand's image landmarks at
 * drawing time from its last two smoothed frames:
 *
 * - Velocity per landmark from the last two One Euro outputs (the display
 *   landmarks, already smoothed), so jitter is not amplified.
 * - Travel decays: offset = v·τ·(1 − e^(−dt/τ)), with τ = `decayMs`, so a hand
 *   that stops or turns back overshoots by at most v·τ.
 * - Never more than `maxAheadMs` past the newest detection (the camera time of
 *   that frame): beyond it the drawing holds.
 * - No snapping: when a new detection arrives, the difference between what was
 *   on screen and the new prediction is kept as an offset that fades with
 *   `blendMs`, so the drawing glides to the new position.
 *
 * Only drawing uses this. Gestures and plucking use the real detections and
 * the swept-path logic (PLAN.md, Playing), so a prediction can never pluck a
 * string or start a pinch. Pure logic: no DOM.
 */
import type { HandFrame, Point3 } from './types';

export const RENDER_PREDICT = {
  /** Predict at most this far past the newest detection, ms. */
  maxAheadMs: 100,
  /** Velocity decay time constant while predicting, ms. */
  decayMs: 80,
  /** A new detection's correction fades over this time constant, ms. */
  blendMs: 45,
  /** Velocities from frames further apart than this are not trusted (a gap or a new hand), ms. */
  maxGapMs: 200,
  /** Speeds above this (image heights per second) are capped, to bound a glitch's effect. */
  maxSpeed: 6,
};

interface Track {
  /** Newest smoothed landmarks and their camera time. */
  last: Point3[];
  t: number;
  /** Velocity per landmark, image units per ms. */
  v: { x: number; y: number }[];
  /** Correction offset at `blendFrom`, fading. */
  offset: { x: number; y: number }[];
  blendFrom: number;
  /** What was drawn last (to compute the correction when a new frame arrives). */
  drawn: Point3[] | null;
  drawnT: number;
  seen: number;
}

export class RenderPredictor {
  private tracks = new Map<number, Track>();
  private frame = 0;

  constructor(private readonly cfg = RENDER_PREDICT) {}

  /**
   * A new detection result for hand `id` (its display landmarks and camera
   * time). Call once per detection, for tracked hands only; coasting hands
   * are already predicted by persistence and are drawn as they are.
   */
  observe(id: number, hand: HandFrame, t: number): void {
    const c = this.cfg;
    const lm = hand.landmarks;
    const tr = this.tracks.get(id);
    if (!tr || t <= tr.t || t - tr.t > c.maxGapMs || tr.last.length !== lm.length) {
      this.tracks.set(id, {
        last: lm.map((p) => ({ ...p })),
        t,
        v: lm.map(() => ({ x: 0, y: 0 })),
        offset: lm.map(() => ({ x: 0, y: 0 })),
        blendFrom: t,
        drawn: null,
        drawnT: t,
        seen: this.frame,
      });
      return;
    }
    const dt = t - tr.t;
    const maxV = c.maxSpeed / 1000;
    // What the screen showed just before this result arrived, at the new frame's own time.
    const before = tr.drawn;
    for (let i = 0; i < lm.length; i++) {
      const p = lm[i]!;
      const q = tr.last[i]!;
      let vx = (p.x - q.x) / dt;
      let vy = (p.y - q.y) / dt;
      const s = Math.hypot(vx, vy);
      if (s > maxV) {
        vx *= maxV / s;
        vy *= maxV / s;
      }
      tr.v[i] = { x: vx, y: vy };
      tr.last[i] = { ...p };
    }
    tr.t = t;
    // The correction: what was on screen last, minus where the new prediction puts it at that same moment.
    const at = before ? Math.max(t, tr.drawnT) : t;
    const travel = this.travel(at - t);
    for (let i = 0; i < lm.length; i++) {
      const p = tr.last[i]!;
      const v = tr.v[i]!;
      tr.offset[i] = before ? { x: before[i]!.x - (p.x + v.x * travel), y: before[i]!.y - (p.y + v.y * travel) } : { x: 0, y: 0 };
    }
    tr.blendFrom = at;
    tr.seen = this.frame;
  }

  /**
   * The landmarks to draw for hand `id` at time `now` (the same clock as the
   * observed times), or null if the hand is unknown. World landmarks and
   * handedness are taken from `hand` unchanged.
   */
  draw(id: number, hand: HandFrame, now: number): HandFrame {
    const c = this.cfg;
    const tr = this.tracks.get(id);
    if (!tr) return hand;
    const travel = this.travel(now - tr.t);
    const fade = Math.exp(-Math.max(0, now - tr.blendFrom) / c.blendMs);
    const out: Point3[] = new Array<Point3>(tr.last.length);
    for (let i = 0; i < tr.last.length; i++) {
      const p = tr.last[i]!;
      const v = tr.v[i]!;
      const o = tr.offset[i]!;
      out[i] = { x: p.x + v.x * travel + o.x * fade, y: p.y + v.y * travel + o.y * fade, z: p.z };
    }
    tr.drawn = out;
    tr.drawnT = now;
    return { ...hand, landmarks: out };
  }

  /** How far past hand `id`'s newest detection `now` is, in ms (null if unknown): the debug view's "predicted". */
  aheadMs(id: number, now: number): number | null {
    const tr = this.tracks.get(id);
    return tr ? Math.max(0, now - tr.t) : null;
  }

  /** Decayed travel time for `dt` ms past a detection (capped at maxAheadMs ahead). */
  private travel(dt: number): number {
    const ahead = Math.max(0, Math.min(this.cfg.maxAheadMs, dt));
    return this.cfg.decayMs * (1 - Math.exp(-ahead / this.cfg.decayMs));
  }

  /** Call once per detection frame with the ids still in view; forgets the others. */
  keep(ids: Iterable<number>): void {
    this.frame++;
    const keep = new Set(ids);
    for (const id of this.tracks.keys()) if (!keep.has(id)) this.tracks.delete(id);
  }

  reset(): void {
    this.tracks.clear();
  }
}
