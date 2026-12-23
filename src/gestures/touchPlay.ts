/**
 * Playing by touch or mouse, in camera space (PLAN.md, Play by touch). Pure.
 *
 * - A string being drawn has a preview whose note follows its length, by the same rule as a string made by hand.
 *   There is no hand to measure it by, so its unit is a fixed "palm": the lowest note is about the width of an
 *   upright phone's picture.
 * - A swipe plucks the strings it crosses, found the same way as a hand's (pluck.ts). Fingers on glass are much
 *   faster than hands in the air, so full strength needs more speed.
 */
import type { InstrumentId } from '../model/instruments';
import { PitchTracker } from '../model/pitch';
import type { Pt } from '../tracking/space';
import { GESTURES } from './config';
import { INDEX_POINT, PluckDetector, type Pluck, type PluckString } from './pluck';

export const TOUCH_PLAY = {
  /** The palm length strings drawn by touch are measured in, camera space (a hand at a comfortable distance). */
  palm: 0.14,
  /** Slower than this across a string is silent; this fast is full strength (palm lengths per second). */
  minSpeed: 1,
  fullSpeed: 30,
  /** After a rest longer than this a swipe starts afresh, ms. */
  maxGapMs: 120,
};

export class TouchPlay {
  private pitch: PitchTracker | null = null;
  private readonly plucker = new PluckDetector({ ...GESTURES.pluck, minSpeed: TOUCH_PLAY.minSpeed, pointerMinSpeed: TOUCH_PLAY.minSpeed, fullSpeed: TOUCH_PLAY.fullSpeed, maxGapMs: TOUCH_PLAY.maxGapMs });
  /** The string being drawn now, or null. */
  preview: { a: Pt; b: Pt; note: number; instrument: InstrumentId } | null = null;

  /** The string being drawn reaches from a to b (`tracker`: the board's, for the chosen scale and octave). True when its note changed. */
  draw(a: Pt, b: Pt, instrument: InstrumentId, tracker = (): PitchTracker => new PitchTracker(instrument)): boolean {
    this.pitch ??= tracker();
    const before = this.preview?.note;
    const note = this.pitch.update(Math.hypot(b.x - a.x, b.y - a.y) / TOUCH_PLAY.palm);
    this.preview = { a, b, note, instrument };
    return before !== undefined && before !== note;
  }

  endDraw(): void {
    this.pitch = null;
    this.preview = null;
  }

  /** A swiping finger (or the mouse) is at `at`: the strings it just crossed. */
  swipe(id: number, at: Pt, strings: readonly PluckString[], t: number): Pluck[] {
    const points: Pt[] = [];
    // Only one of a hand's points: the fingertip.
    points[INDEX_POINT] = at;
    return this.plucker.update([{ id, points, palm: TOUCH_PLAY.palm, blocked: false, pointing: true }], strings, t);
  }

  endSwipe(): void {
    this.plucker.reset();
  }
}
