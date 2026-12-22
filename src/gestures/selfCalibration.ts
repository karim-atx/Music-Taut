/**
 * Guarded online self-calibration of the picker-mode distance start
 * (GESTURES.pinch.selfCal; docs/history/qa/round1-synthesis.md, conflict 1). Pure.
 *
 * Learns this player's thumb–index distance (hand sizes) when touching and
 * when open, during play, and moves the start level `on` towards a value
 * between them, within safe limits:
 * - touching: the median distance of a distance pinch held `minHoldMs` or
 *   longer (not ended by a fist), one sample per pinch;
 * - open: frames of a hand that is still (under `maxOpenSpeed` hand sizes per
 *   second), palm-on or back-on (side-on, the thumb overlaps the index in
 *   the picture), not pinching, and clearly open (over `distance.off`);
 * - target = min(touchK × touch, openK × open p10), clamped to `lo`–`hi` ×
 *   the shipped `on` (never above it with `tightenOnly`). Nothing changes
 *   before `minTouches` pinches and `minOpen` open frames.
 * A false pinch adds a "touching" sample, which would pull `on` up (QA-2:
 * the naive version raised phone false pinches 3.4 → 5.4/min); the cap at
 * openK × the open level and the `hi` limit stop that loop.
 */
import { GESTURES } from './config';

export class DistanceSelfCalibration {
  private touches: number[] = [];
  private open: number[] = [];
  private value: number;

  constructor(private readonly cfg = GESTURES.pinch.selfCal, private readonly base = GESTURES.pinch.distance.on) {
    this.value = base;
  }

  /** The start level to use now. */
  get on(): number {
    return this.cfg.enabled ? this.value : this.base;
  }

  /** Learned levels (dev view, decision log). */
  get state(): { on: number; touch: number | null; open: number | null; touches: number; openFrames: number } {
    return { on: this.on, touch: median(this.touches), open: quantile(this.open, 0.1), touches: this.touches.length, openFrames: this.open.length };
  }

  /** A distance pinch ended (not by a fist): its distances while held, and how long it was held. */
  pinchEnded(distances: readonly number[], heldMs: number, byFist: boolean): void {
    if (byFist || heldMs < this.cfg.minHoldMs || distances.length < 2) return;
    this.touches.push(median(distances)!);
    if (this.touches.length > 40) this.touches.shift();
    this.refresh();
  }

  /** A frame of a hand that is not pinching. */
  openFrame(d: number, speed: number, orientation: 'palm' | 'side' | 'back', off = GESTURES.pinch.distance.off): void {
    if (speed >= this.cfg.maxOpenSpeed || orientation === 'side' || !(d > off)) return;
    this.open.push(d);
    if (this.open.length > 600) this.open.shift();
    if (this.open.length % 20 === 0) this.refresh();
  }

  reset(): void {
    this.touches = [];
    this.open = [];
    this.value = this.base;
  }

  private refresh(): void {
    const c = this.cfg;
    if (this.touches.length < c.minTouches || this.open.length < c.minOpen) return;
    const target = Math.min(c.touchK * median(this.touches)!, c.openK * quantile(this.open, 0.1)!);
    const hi = c.tightenOnly ? 1 : c.hi;
    this.value = Math.min(this.base * hi, Math.max(this.base * c.lo, target));
  }
}

function median(xs: readonly number[]): number | null {
  return quantile(xs, 0.5);
}

function quantile(xs: readonly number[], q: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))]!;
}
