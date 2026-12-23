/**
 * Nobody in front of the camera: looking for hands is the app's largest cost (with no hand in view MediaPipe searches
 * the whole picture on every frame), so after a minute without one it looks 8 times a second instead of up to 60. The
 * first hand brings back full speed at once; it is found at most an eighth of a second later. Pure.
 */
export const IDLE = { afterMs: 60_000, perSecond: 8 };

export class IdleWatch {
  private last = -Infinity;

  constructor(private readonly cfg = IDLE) {}

  /** A hand is in view, or play has just started. */
  active(t: number): void {
    this.last = t;
  }

  /** The shortest time between two detections now, ms (0: every camera frame). */
  gapMs(t: number): number {
    return t - this.last > this.cfg.afterMs ? 1000 / this.cfg.perSecond : 0;
  }
}
