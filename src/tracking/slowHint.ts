/**
 * "Hand tracking is slow on this device" (Round 3, graceful fallback). Pure.
 *
 * Under about 6 results a second, hands jump between frames, pinches are
 * missed and plucks come late. When that lasts (`sustainMs`; the lowest
 * capability tier has had time to help), the app says so plainly and what
 * might help. It hides once tracking has been fast enough for `hideAfterMs`.
 */
export const SLOW_HINT = { minFps: 6, sustainMs: 15_000, hideAfterMs: 5000 };

export class SlowHint {
  private slowSince: number | null = null;
  private okSince: number | null = null;
  private shown = false;

  constructor(private readonly cfg = SLOW_HINT) {}

  get visible(): boolean {
    return this.shown;
  }

  /** `fps`: processed frames per second over the last few seconds. */
  update(fps: number, t: number): boolean {
    if (fps < this.cfg.minFps) {
      this.okSince = null;
      this.slowSince ??= t;
      if (t - this.slowSince >= this.cfg.sustainMs) this.shown = true;
    } else {
      this.slowSince = null;
      if (this.shown) {
        this.okSince ??= t;
        if (t - this.okSince >= this.cfg.hideAfterMs) this.shown = false;
      }
    }
    return this.shown;
  }

  reset(): void {
    this.slowSince = this.okSince = null;
    this.shown = false;
  }
}
