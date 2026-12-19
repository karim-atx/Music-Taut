/**
 * Choosing by pointing: a fingertip that stays on a target for a moment
 * selects it (PLAN.md, recognition audit: instrument picker and fixing a
 * string's instrument). Pure: targets and points in any one coordinate space.
 *
 * - A target is selected once a point has stayed inside it for `dwellMs`.
 * - Staying on it longer selects it again every `repeatMs` (0: never), so
 *   pointing at a string's tag keeps cycling its instrument.
 * - Moving off it, or the point disappearing for longer than `graceMs`,
 *   starts over (a dropped frame or two does not).
 */
export interface DwellTarget<K> {
  key: K;
  /** Centre and radius (circle), or a rectangle. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DwellState<K> {
  /** The target the point is on, or null. */
  hover: K | null;
  /** 0..1 towards the next selection. */
  progress: number;
  /** Selected on this update, or null. */
  selected: K | null;
}

export const DWELL = { pickMs: 400, fixMs: 500, fixRepeatMs: 800, graceMs: 150 };

export class DwellSelector<K> {
  private on: K | null = null;
  private since = 0;
  private lastSeen = -Infinity;
  private fired = 0;

  constructor(private readonly opts: { dwellMs: number; repeatMs: number; graceMs?: number }) {}

  /** `point`: the pointing fingertip now, or null (no pointing hand). */
  update(t: number, point: { x: number; y: number } | null, targets: readonly DwellTarget<K>[]): DwellState<K> {
    const grace = this.opts.graceMs ?? DWELL.graceMs;
    const hit = point ? targets.find((r) => point.x >= r.x0 && point.x <= r.x1 && point.y >= r.y0 && point.y <= r.y1) : undefined;
    if (hit) {
      this.lastSeen = t;
      if (this.on !== hit.key) {
        this.on = hit.key;
        this.since = t;
        this.fired = 0;
      }
    } else if (this.on !== null && (point !== null || t - this.lastSeen > grace)) {
      // Moved off (or gone for longer than the grace time): start over.
      this.on = null;
      this.fired = 0;
    }
    if (this.on === null) return { hover: null, progress: 0, selected: null };
    const held = t - this.since;
    const due = this.fired === 0 ? this.opts.dwellMs : this.opts.dwellMs + this.fired * this.opts.repeatMs;
    let selected: K | null = null;
    if (held >= due && (this.fired === 0 || this.opts.repeatMs > 0)) {
      selected = this.on;
      this.fired++;
    }
    const nextDue = this.fired === 0 ? this.opts.dwellMs : this.opts.repeatMs > 0 ? this.opts.dwellMs + this.fired * this.opts.repeatMs : Infinity;
    const prevDue = this.fired === 0 ? 0 : this.opts.dwellMs + (this.fired - 1) * this.opts.repeatMs;
    const progress = Number.isFinite(nextDue) ? Math.max(0, Math.min(1, (held - prevDue) / (nextDue - prevDue))) : 1;
    return { hover: this.on, progress, selected };
  }

  reset(): void {
    this.on = null;
    this.fired = 0;
    this.lastSeen = -Infinity;
  }
}
