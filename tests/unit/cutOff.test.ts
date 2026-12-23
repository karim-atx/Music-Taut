/** A hand cut off at the image edge (GESTURES.pinch.cutOff): MediaPipe guesses its fingers, so it is not read. */
import { describe, expect, it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import { HandPinch, type PinchState } from '../../src/gestures/pinch';
import { landmarksOutside, tipsOutside } from '../../src/tracking/handBox';
import type { HandFrame } from '../../src/tracking/types';
import { SIMPLE } from '../helpers/simplePinch';
import { OPEN_HAND, pinching, placed } from '../helpers/synthetic';

const ASPECT = 4 / 3;
const CUT = GESTURES.pinch.cutOff;
const HAND = placed(OPEN_HAND, 0.5, 0.7);
const PINCHED = pinching(HAND, 'index');

/** Feeds `h` from `from` for `ms` at 30 fps; returns the last state and the time after it. */
function feed(p: HandPinch, h: HandFrame, from: number, ms: number): { s: PinchState; t: number } {
  let s = p.state;
  let t = from;
  for (; t < from + ms; t += 33) s = p.update(h, 'tracked', t, ASPECT);
  return { s, t };
}

describe('a hand cut off at the image edge', () => {
  /** The hand moved so its fingertips (and thumb tip) lie beyond the right edge of the image. */
  const cut = (h: HandFrame) => {
    const maxX = Math.max(...h.landmarks.map((p) => p.x));
    return placed(h, h.landmarks[0]!.x + (1.02 - maxX) + 0.04, h.landmarks[0]!.y);
  };

  it('counts landmarks and tips outside the image', () => {
    expect(landmarksOutside(HAND)).toBe(0);
    expect(tipsOutside(cut(HAND))).toBeGreaterThanOrEqual(CUT.tips);
    // Wrist and palm out, fingertips in view: not cut off.
    const low = placed(HAND, 0.5, 1.08);
    expect(tipsOutside(low)).toBeLessThan(CUT.tips);
    expect(landmarksOutside(low)).toBeGreaterThan(0);
  });

  it('nothing starts while cut off, and the scores read nothing', () => {
    const p = new HandPinch(SIMPLE);
    const s = feed(p, cut(PINCHED), 0, 1500).s;
    expect(s.finger).toBeNull();
    expect(s.cutOff).toBe(true);
    expect(Math.max(...Object.values(s.scores))).toBe(0);
  });

  it(`a held pinch is kept for holdMs (${CUT.holdMs} ms) while cut off, then ends; it comes back at once in view`, () => {
    const p = new HandPinch(SIMPLE);
    let { t } = feed(p, PINCHED, 0, 300);
    const from = t;
    for (; t < from + CUT.holdMs - 50; t += 33) p.update(cut(PINCHED), 'tracked', t, ASPECT);
    expect(p.state.finger).toBe('index');
    // Back in view, still pinching: held (and still the same pinch).
    expect(p.update(PINCHED, 'tracked', t, ASPECT).finger).toBe('index');
    expect(p.state.serial).toBe(1);
    // Cut off for longer than the hold: ends.
    t += 33;
    for (const s0 = t; t < s0 + CUT.holdMs + 100; t += 33) p.update(cut(PINCHED), 'tracked', t, ASPECT);
    expect(p.state.finger).toBeNull();
  });

  it('a pinch with only the wrist below the image is read as usual', () => {
    const low = (h: HandFrame) => placed(h, 0.5, 1.03);
    expect(tipsOutside(low(PINCHED))).toBeLessThan(CUT.tips);
    expect(landmarksOutside(low(PINCHED))).toBeLessThan(CUT.outside);
    expect(feed(new HandPinch(SIMPLE), low(PINCHED), 0, 400).s.finger).toBe('index');
  });
});
