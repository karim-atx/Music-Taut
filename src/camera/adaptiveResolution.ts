/**
 * Decides when to drop the camera from 1280×720 to 640×480 because hand
 * detection is too slow (PLAN.md, Phones: adaptive quality). Pure logic.
 *
 * It steps down once and never back up, so it cannot flip back and forth.
 */
export interface AdaptiveResolutionOptions {
  /** Mean detection time above which to step down, in ms. */
  slowDetectionMs: number;
  /** Detection must stay slow for this long first, in ms. */
  sustainMs: number;
  /** Frames to average over. */
  window: number;
}

export const DEFAULT_ADAPTIVE: AdaptiveResolutionOptions = { slowDetectionMs: 30, sustainMs: 3000, window: 20 };

export class AdaptiveResolution {
  private readonly opts: AdaptiveResolutionOptions;
  private samples: number[] = [];
  private slowSince: number | null = null;
  private stepped = false;

  constructor(options: Partial<AdaptiveResolutionOptions> = {}) {
    this.opts = { ...DEFAULT_ADAPTIVE, ...options };
  }

  get steppedDown(): boolean {
    return this.stepped;
  }

  /** Feed each frame's detection time. Returns true exactly once: when it is time to step down. */
  add(detectionMs: number, nowMs: number): boolean {
    if (this.stepped) return false;
    this.samples.push(detectionMs);
    if (this.samples.length > this.opts.window) this.samples.shift();
    if (this.samples.length < this.opts.window) return false;
    const mean = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    if (mean <= this.opts.slowDetectionMs) {
      this.slowSince = null;
      return false;
    }
    this.slowSince ??= nowMs;
    if (nowMs - this.slowSince < this.opts.sustainMs) return false;
    this.stepped = true;
    return true;
  }
}
