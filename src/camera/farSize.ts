/**
 * A larger camera picture for players far from the camera (PLAN.md, Hand tracking: Camera). Pure: no camera, no DOM.
 *
 * Hand tracking cuts each hand out of the picture and shrinks or enlarges it to 224 pixels, so a hand under about 15%
 * of a 720p picture is blown up from fewer than 110 pixels: finger positions get coarse and pinches are missed. At
 * 1080p the same hand has half as many pixels again. Close up it gains nothing and costs power, so the picture is only
 * enlarged when the hands stay small, on a camera that keeps up, and at most once up and once down for each camera
 * start (each change stops the picture for a moment).
 *
 * update() is called on every detection and says when to ask for another size; the caller asks the camera and reports
 * what came of it (settled()).
 */
export type PictureSize = 'usual' | 'large';

export const FAR_SIZE = {
  /** The larger picture (upright: 1440×1920, 3:4). */
  large: { width: 1920, height: 1080 },
  /** Go up when the largest hand has stayed under this share of the picture (its longer side against the picture's shorter side: in an upright picture the height is the long side, and a hand at a normal distance read as far away) … */
  smallHand: 0.15,
  /** … for this long, ms. */
  smallMs: 4000,
  /** Go back when it has stayed over this … */
  bigHand: 0.22,
  /** … for this long, ms. */
  bigMs: 6000,
  /** The camera must give this many frames a second, before and after. */
  minFps: 25,
  /** After a change the camera gets this long to settle before its speed counts, and then this long under `minFps` is too slow, ms. */
  settleMs: 3000,
  slowMs: 3000,
  /** No change while a string is being pulled or was played this recently, ms: hands are lost for a moment. */
  quietMs: 1500,
};

export interface FarInput {
  t: number;
  /** The largest hand's size (tracking/distanceHint.ts, sideShare), or null with no hand in view. */
  hand: number | null;
  /** Frames a second the camera really gives, over the last second. */
  fps: number;
  /** Something must not be interrupted: a video or landmark recording, a test, a string being pulled, a flick just now. */
  busy: boolean;
  /** The low capability tier: never the large picture. */
  low: boolean;
}

export class FarSize {
  private now: PictureSize = 'usual';
  /** Went up already, or never may (the camera has no larger size, or is too slow for it). */
  private done = false;
  private smallSince: number | null = null;
  private bigSince: number | null = null;
  private slowSince: number | null = null;
  private changedAt = -Infinity;
  private asking = false;
  /** Why it went back or stayed (readout, tests). */
  note = '';

  constructor(private readonly cfg = FAR_SIZE) {}

  get size(): PictureSize {
    return this.now;
  }

  /** The size to ask the camera for now, or null to leave it. */
  update(x: FarInput): PictureSize | null {
    const { cfg } = this;
    const since = (yes: boolean, before: number | null) => (yes ? (before ?? x.t) : null);
    // No hand in view says nothing about the distance: the small time starts over, the big one too.
    this.smallSince = since(x.hand !== null && x.hand < cfg.smallHand, this.smallSince);
    this.bigSince = since(x.hand !== null && x.hand > cfg.bigHand, this.bigSince);
    this.slowSince = since(x.fps < cfg.minFps && x.t - this.changedAt > cfg.settleMs, this.slowSince);
    if (this.asking || x.busy) return null;
    if (this.now === 'usual') {
      if (this.done || x.low || x.fps < cfg.minFps || this.smallSince === null || x.t - this.smallSince < cfg.smallMs) return null;
      return this.ask('large');
    }
    if (x.low) return this.ask('usual', 'device too slow');
    if (this.slowSince !== null && x.t - this.slowSince >= cfg.slowMs) return this.ask('usual', `under ${cfg.minFps} fps`);
    if (this.bigSince !== null && x.t - this.bigSince >= cfg.bigMs) return this.ask('usual', 'closer again');
    return null;
  }

  private ask(size: PictureSize, why = ''): PictureSize {
    this.asking = true;
    if (size === 'large') this.done = true;
    this.note = why;
    return size;
  }

  /** The camera has answered: the size it has now. `why`: what kept it from changing. */
  settled(t: number, size: PictureSize, why?: string): void {
    this.asking = false;
    this.now = size;
    this.changedAt = t;
    this.slowSince = this.bigSince = this.smallSince = null;
    if (why) this.note = why;
  }

  /** This camera stays at its usual size (it was too slow for even that, or a size was fixed for testing). */
  never(why: string): void {
    this.done = true;
    this.note = why;
  }
}
