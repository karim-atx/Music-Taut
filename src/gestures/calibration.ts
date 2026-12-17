/**
 * Quick personal pinch calibration (PLAN.md, Pinch detection: calibration).
 * Pure: the app shows the prompts and stores the result (ui/calibrationStore.ts).
 *
 * About 10 s: open the hand once, then pinch each finger once. While each
 * prompt shows, the pinch scores of the hand are collected (after a short
 * reaction time). For each finger, the start level `on` moves only as much
 * as this person needs:
 * - easier, if their pinch of that finger scores below `on` (plus a little
 *   room): `on` comes down to just under it;
 * - harder, if that finger scores close to `on` while they do not pinch it
 *   (open hand, other fingers): `on` goes up to stay clear of it (this wins).
 * `off` moves with `on`. The shift is limited (`maxEasier`, `maxHarder`), so a
 * bad calibration can never make pinching impossible or constant. Without a
 * calibration the app uses the trained levels unchanged. (Round 2: moving
 * `on` to the middle between the two made it worse on the recordings: most
 * pinches already score far above `on`, so it only lowered the levels.)
 */
import { FINGERS, type Finger } from '../model/instruments';
import { GESTURES } from './config';

export interface PinchCalibration {
  version: 1;
  /** Added to a finger's `on` and `off` levels (negative: easier). */
  shift: Record<Finger, number>;
  /** When it was made, ms since 1970. */
  at: number;
}

export const CALIBRATION = {
  /** The prompts, in order, and how long each shows, ms. */
  steps: [
    { what: 'open' as const, ms: 2000 },
    ...FINGERS.map((f) => ({ what: f, ms: 2000 })),
  ],
  /** Scores are collected from this long after a prompt appears (reaction time), ms. */
  reactMs: 700,
  /** A finger needs this many frames of its own pinch to be calibrated. */
  minFrames: 4,
  /** Largest shift of a level, easier and harder. */
  maxEasier: 0.15,
  maxHarder: 0.1,
  /** `off` stays at least this far below `on`. */
  minGap: 0.12,
  /** Quantiles: a typical held pinch (low end) and a high not-pinching score. */
  pinchQuantile: 0.3,
  restQuantile: 0.95,
  /** Room kept below a typical pinch, and above a high resting score. */
  pinchRoom: 0.05,
  restRoom: 0.1,
};

export type CalibrationWhat = 'open' | Finger;

const quantile = (a: readonly number[], q: number) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]!;
};

/** Collects scores during the prompts and turns them into a calibration. */
export class CalibrationSession {
  private readonly scores = new Map<CalibrationWhat, Record<Finger, number>[]>();
  private readonly start: number;

  constructor(t0: number, private readonly cfg = CALIBRATION) {
    this.start = t0;
  }

  /** The prompt showing at time t, or null when done. */
  stepAt(t: number): { what: CalibrationWhat; index: number; leftMs: number } | null {
    let s = this.start;
    for (let i = 0; i < this.cfg.steps.length; i++) {
      const step = this.cfg.steps[i]!;
      if (t < s + step.ms) return { what: step.what, index: i, leftMs: s + step.ms - t };
      s += step.ms;
    }
    return null;
  }

  /** The main hand's pinch scores on one frame (tracked frames only). */
  add(t: number, scores: Readonly<Record<Finger, number>>): void {
    const st = this.stepAt(t);
    if (!st) return;
    this.addFor(st.what, this.cfg.steps[st.index]!.ms - st.leftMs, scores);
  }

  /** Scores seen `intoMs` after the prompt for `what` appeared (also used to replay recordings). */
  addFor(what: CalibrationWhat, intoMs: number, scores: Readonly<Record<Finger, number>>): void {
    if (intoMs < this.cfg.reactMs) return;
    const list = this.scores.get(what) ?? [];
    list.push({ ...scores });
    this.scores.set(what, list);
  }

  /** The calibration, or null if too little was seen (the hand was not tracked). */
  result(now: number, base: (f: Finger) => { on: number; off: number }): PinchCalibration | null {
    const shift = {} as Record<Finger, number>;
    let any = false;
    for (const f of FINGERS) {
      const mine = (this.scores.get(f) ?? []).map((s) => s[f]);
      const rest = [...this.scores.entries()].filter(([w]) => w !== f).flatMap(([, l]) => l.map((s) => s[f]));
      if (mine.length < this.cfg.minFrames || !rest.length) {
        shift[f] = 0;
        continue;
      }
      any = true;
      const pinched = quantile(mine, this.cfg.pinchQuantile);
      const resting = quantile(rest, this.cfg.restQuantile);
      const b = base(f);
      let k = Math.min(0, pinched - this.cfg.pinchRoom - b.on);
      k = Math.max(k, resting + this.cfg.restRoom - b.on);
      shift[f] = clampShift(k, this.cfg);
    }
    return any ? { version: 1, shift, at: now } : null;
  }
}

const clampShift = (v: number, cfg = CALIBRATION) => Math.max(-cfg.maxEasier, Math.min(cfg.maxHarder, v));

/** A finger's levels with the calibration applied (within the safe limits). */
export function applyCalibration(
  base: { on: number; off: number },
  f: Finger,
  c: PinchCalibration | null,
  _cfg = GESTURES.pinch,
  lim = CALIBRATION,
): { on: number; off: number } {
  if (!c) return base;
  const k = clampShift(Number.isFinite(c.shift[f]) ? c.shift[f] : 0, lim);
  const on = base.on + k;
  const off = Math.min(base.off + k, on - lim.minGap);
  return { on, off };
}

/** A stored calibration read back: checked, or null if it is not one. */
export function parseCalibration(v: unknown): PinchCalibration | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Partial<PinchCalibration>;
  if (o.version !== 1 || !o.shift || typeof o.at !== 'number') return null;
  const shift = {} as Record<Finger, number>;
  for (const f of FINGERS) {
    const x = (o.shift as Record<string, unknown>)[f];
    shift[f] = typeof x === 'number' && Number.isFinite(x) ? clampShift(x) : 0;
  }
  return { version: 1, shift, at: o.at };
}
