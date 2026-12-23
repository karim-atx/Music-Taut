/**
 * Comfort (PLAN.md, Visuals: Comfort; WCAG 2.3.1): small flashes (a pluck's flare, a pinch locking, a string
 * snapping in) happen at most twice in any second in one area of the picture. Pure.
 */
import type { Pt } from '../tracking/space';

export const FLASH = {
  perSecond: 2,
  /** One area: this far around, in camera space (the image's short side is 1). */
  radius: 0.2,
};

const KEEP = 32;

export class FlashLimiter {
  private readonly seen = Array.from({ length: KEEP }, () => ({ t: -Infinity, x: 0, y: 0 }));
  private next = 0;

  /** May something flash at `p` now? Counts it if so. */
  allow(p: Pt, t: number): boolean {
    let near = 0;
    for (const s of this.seen) if (Math.abs(t - s.t) < 1000 && Math.hypot(s.x - p.x, s.y - p.y) < FLASH.radius) near++;
    // Everything still remembered is recent: too much is going on anywhere to add more.
    if (near >= FLASH.perSecond || Math.abs(t - this.seen[this.next]!.t) < 1000) return false;
    const s = this.seen[this.next]!;
    this.next = (this.next + 1) % KEEP;
    s.t = t;
    s.x = p.x;
    s.y = p.y;
    return true;
  }
}
