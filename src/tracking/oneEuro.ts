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

  filter(value: number, tMs: number): number {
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
    const cutoff = p.minCutoff + p.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

/** Filters a list of 3D points, one filter per coordinate. */
class PointsFilter {
  private filters: OneEuroFilter[] = [];

  constructor(private readonly params: () => OneEuroParams) {}

  filter(points: readonly Point3[], tMs: number): Point3[] {
    while (this.filters.length < points.length * 3) this.filters.push(new OneEuroFilter(this.params));
    return points.map((p, i) => ({
      x: this.filters[i * 3]!.filter(p.x, tMs),
      y: this.filters[i * 3 + 1]!.filter(p.y, tMs),
      z: this.filters[i * 3 + 2]!.filter(p.z, tMs),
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

  smooth(hand: HandFrame, tMs: number): HandFrame {
    return {
      ...hand,
      landmarks: this.image.filter(hand.landmarks, tMs),
      worldLandmarks: this.world.filter(hand.worldLandmarks, tMs),
    };
  }
}
