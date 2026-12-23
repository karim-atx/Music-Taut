/**
 * One Euro filter (Casiez, Roussel, Vogel, CHI 2012): a low-pass filter whose
 * cutoff rises with speed, so still hands are steady and fast moves do not lag.
 * https://cristal.univ-lille.fr/~casiez/1euro/
 *
 * Pure logic. Uses timestamps (ms), not frame counts.
 */
import type { OneEuroParams } from './config';
import type { HandFrame, Point3 } from './types';

function alpha(cutoffHz: number, dtSec: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dtSec);
}

export class OneEuroFilter {
  private x: number | null = null;
  private dx = 0;
  private lastMs = 0;

  /** `params` is read on every call, so live changes apply at once. */
  constructor(private readonly params: () => OneEuroParams) {}

  reset(): void {
    this.x = null;
    this.dx = 0;
  }

  /** `gain` scales the speed (not the value): how much of a hand size one unit is. */
  filter(value: number, tMs: number, gain = 1): number {
    if (this.x === null) {
      this.x = value;
      this.dx = 0;
      this.lastMs = tMs;
      return value;
    }
    const dt = (tMs - this.lastMs) / 1000;
    if (dt <= 0) return this.x;
    this.lastMs = tMs;
    const p = this.params();
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(p.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = p.minCutoff + p.beta * Math.abs(this.dx) * gain;
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

/** Scale of the speed across and down the picture. */
export interface Gain {
  x: number;
  y: number;
}
const NO_GAIN: Gain = { x: 1, y: 1 };

/**
 * The same movement of the hand must be smoothed alike in any picture. Landmarks are shares of the picture, so in an
 * upright (tall) one a move up or down counted for less, and a small hand's moves for less than a large one's: both
 * were smoothed more, and lagged. This measures the speed against the hand instead, alike in every direction. 1 is a
 * hand 0.3 of a sideways picture's height moving up or down, what the filter was tuned on.
 */
export function handGain(handPx: number, width: number, height: number): Gain {
  if (!(handPx > 0)) return NO_GAIN;
  const within = (v: number) => Math.min(4, Math.max(0.5, v));
  return { x: within((0.3 * width) / handPx), y: within((0.3 * height) / handPx) };
}

/** Filters a list of 3D points, one filter per coordinate. */
class PointsFilter {
  private filters: OneEuroFilter[] = [];

  constructor(private readonly params: () => OneEuroParams) {}

  filter(points: readonly Point3[], tMs: number, gain: Gain = NO_GAIN): Point3[] {
    while (this.filters.length < points.length * 3) this.filters.push(new OneEuroFilter(this.params));
    return points.map((p, i) => ({
      x: this.filters[i * 3]!.filter(p.x, tMs, gain.x),
      y: this.filters[i * 3 + 1]!.filter(p.y, tMs, gain.y),
      z: this.filters[i * 3 + 2]!.filter(p.z, tMs, gain.x),
    }));
  }
}

/** Smooths every landmark of one hand, in image and world coordinates. */
export class HandSmoother {
  private readonly image: PointsFilter;
  private readonly world: PointsFilter;

  constructor(imageParams: () => OneEuroParams, worldParams: () => OneEuroParams) {
    this.image = new PointsFilter(imageParams);
    this.world = new PointsFilter(worldParams);
  }

  smooth(hand: HandFrame, tMs: number, gain?: Gain): HandFrame {
    return {
      ...hand,
      landmarks: this.image.filter(hand.landmarks, tMs, gain),
      worldLandmarks: this.world.filter(hand.worldLandmarks, tMs),
    };
  }
}
