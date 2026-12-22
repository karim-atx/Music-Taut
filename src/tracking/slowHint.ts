/**
 * One kind message when two-hand tracking stays slow (PLAN.md, Latency and performance). Pure.
 *
 * Under about 12 updates a second with two hands, strings follow the hands in jumps and quick flicks can be missed.
 * Only time with two hands tracked counts (one hand, or none, is lighter work and says little), and only once it
 * has lasted `sustainMs` (the capability tiers have had time to help first). Then the message shows for `showMs`,
 * once per visit: it is advice, not a nag.
 */
export const SLOW_HINT = { minFps: 12, sustainMs: 15_000, showMs: 8000 };

export class SlowHint {
  private slowMs = 0;
  private last: number | null = null;
  private shownAt: number | null = null;

  constructor(private readonly cfg = SLOW_HINT) {}

  /** True once the message has been shown in this visit (it never shows again). */
  get done(): boolean {
    return this.shownAt !== null;
  }

  /** `fps`: processed frames per second over the last few seconds; `hands`: hands tracked now. True while shown. */
  update(fps: number, hands: number, t: number): boolean {
    const dt = this.last === null ? 0 : Math.max(0, Math.min(t - this.last, 1000));
    this.last = t;
    if (this.shownAt !== null) return t - this.shownAt < this.cfg.showMs;
    if (hands >= 2) {
      if (fps < this.cfg.minFps) this.slowMs += dt;
      else this.slowMs = 0;
    }
    if (this.slowMs >= this.cfg.sustainMs) {
      this.shownAt = t;
      return true;
    }
    return false;
  }

  /** A new live session: the slow time starts again (a message already shown stays shown-once). */
  reset(): void {
    this.slowMs = 0;
    this.last = null;
  }
}
