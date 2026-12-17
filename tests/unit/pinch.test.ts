import { describe, expect, it } from 'vitest';
import { HandPinch, PinchTracker, isFist, pinchDistance, pinchPoint } from '../../src/gestures/pinch';
import { HandPersistence } from '../../src/tracking/coasting';
import { OPEN_HAND, loadRecording, pinching, withGap } from '../helpers/synthetic';

/** Feeds the same hand for `ms` at 30 fps; returns the last state. */
function hold(p: HandPinch, hand: typeof OPEN_HAND, from: number, ms: number, status: 'tracked' | 'coasting' = 'tracked') {
  let s = p.update(hand, status, from);
  for (let t = from + 33; t <= from + ms; t += 33) s = p.update(hand, status, t);
  return s;
}

describe('pinch thresholds (world landmarks)', () => {
  it('the open test hand is far from pinching', () => {
    for (const f of ['index', 'middle', 'ring', 'pinky'] as const) expect(pinchDistance(OPEN_HAND, f)).toBeGreaterThan(0.06);
  });

  it('joins below 2.0 cm and leaves above 3.2 cm (index and middle)', () => {
    const p = new HandPinch();
    expect(hold(p, withGap(OPEN_HAND, 'index', 0.021), 0, 300).finger).toBeNull();
    expect(hold(p, withGap(OPEN_HAND, 'index', 0.019), 300, 300).finger).toBe('index');
    // Between the thresholds: still pinching (no flicker at the edge).
    expect(hold(p, withGap(OPEN_HAND, 'index', 0.028), 600, 300).finger).toBe('index');
    expect(hold(p, withGap(OPEN_HAND, 'index', 0.033), 900, 300).finger).toBeNull();
  });

  it('gives ring and pinky 0.5 cm more slack', () => {
    const p = new HandPinch();
    expect(hold(p, withGap(OPEN_HAND, 'ring', 0.024), 0, 300).finger).toBe('ring');
    expect(hold(p, withGap(OPEN_HAND, 'ring', 0.036), 300, 300).finger).toBe('ring');
    expect(hold(p, withGap(OPEN_HAND, 'ring', 0.038), 600, 300).finger).toBeNull();
    const q = new HandPinch();
    expect(hold(q, withGap(OPEN_HAND, 'pinky', 0.024), 0, 300).finger).toBe('pinky');
    const m = new HandPinch();
    expect(hold(m, withGap(OPEN_HAND, 'middle', 0.024), 0, 300).finger).toBeNull();
  });

  it('counts only after the pinch has held for 120 ms', () => {
    const p = new HandPinch();
    const pinched = pinching(OPEN_HAND, 'middle');
    expect(p.update(pinched, 'tracked', 0).finger).toBeNull();
    expect(p.update(pinched, 'tracked', 100).finger).toBeNull();
    expect(p.update(pinched, 'tracked', 125).finger).toBe('middle');
    expect(p.state.since).toBe(125);
  });

  it('ignores a passing touch shorter than 120 ms', () => {
    const p = new HandPinch();
    p.update(OPEN_HAND, 'tracked', 0);
    p.update(pinching(OPEN_HAND, 'index'), 'tracked', 33);
    p.update(pinching(OPEN_HAND, 'index'), 'tracked', 66);
    expect(hold(p, OPEN_HAND, 99, 400).finger).toBeNull();
    expect(p.state.serial).toBe(0);
  });

  it('Simple mode: a multi-finger pinch never starts a pinch, but a held finger stays held', () => {
    const p = new HandPinch();
    expect(hold(p, pinching(OPEN_HAND, ['index', 'middle']), 0, 400).finger).toBeNull();
    const q = new HandPinch();
    hold(q, pinching(OPEN_HAND, 'index'), 0, 300);
    expect(hold(q, pinching(OPEN_HAND, ['index', 'middle']), 300, 300).finger).toBe('index');
  });

  it('coasting: no new pinch starts, and a held pinch is kept until the hand is gone', () => {
    const p = new HandPinch();
    expect(hold(p, pinching(OPEN_HAND, 'index'), 0, 300, 'coasting').finger).toBeNull();
    hold(p, pinching(OPEN_HAND, 'index'), 300, 300);
    expect(hold(p, OPEN_HAND, 600, 300, 'coasting').finger).toBe('index');

    const tracker = new PinchTracker();
    for (let t = 0; t <= 300; t += 33) tracker.update([{ id: 1, hand: pinching(OPEN_HAND, 'index'), status: 'tracked' }], t);
    expect(tracker.update([{ id: 1, hand: OPEN_HAND, status: 'coasting' }], 333).get(1)!.finger).toBe('index');
    // Gone from the list: released; coming back is a new hand.
    tracker.update([], 366);
    expect(tracker.update([{ id: 1, hand: OPEN_HAND, status: 'tracked' }], 400).get(1)!.finger).toBeNull();
  });

  it('places the pinch point between the thumb tip and the fingertip', () => {
    const h = pinching(OPEN_HAND, 'index');
    const p = pinchPoint(h, 'index');
    expect(p.x).toBeCloseTo((h.landmarks[4]!.x + h.landmarks[8]!.x) / 2, 9);
  });
});

describe('pinches in the recordings', () => {
  const run = (name: string) => {
    const rec = loadRecording(name);
    const hp = new HandPersistence({ imageSize: () => rec.source });
    const tracker = new PinchTracker();
    const fingers = new Set<string>();
    for (const f of rec.frames) {
      const view = hp.update(f.hands, f.t);
      for (const s of tracker.update(view.map((h) => ({ id: h.id, hand: h.hand, status: h.status })), f.t).values()) if (s.finger) fingers.add(s.finger);
    }
    return fingers;
  };

  it('a still open hand never pinches (still.json)', () => {
    expect(run('still').size).toBe(0);
  });

  it('a middle-finger flick held against the thumb reads as a middle pinch (flick-fast.json)', () => {
    expect(run('flick-fast')).toEqual(new Set(['middle']));
  });

  it('the index pinch in stretch.json is found', () => {
    expect(run('stretch').has('index')).toBe(true);
  });
});

describe('fist', () => {
  it('an open hand is not a fist', () => {
    expect(isFist(OPEN_HAND)).toBe(false);
  });

  it('fingertips folded to the palm make a fist', () => {
    const h = structuredClone(OPEN_HAND);
    const w = h.worldLandmarks[0]!;
    for (const [tip, mcp] of [[8, 5], [12, 9], [16, 13], [20, 17]] as const) {
      const m = h.worldLandmarks[mcp]!;
      h.worldLandmarks[tip] = { x: w.x + (m.x - w.x) * 0.8, y: w.y + (m.y - w.y) * 0.8, z: m.z };
    }
    expect(isFist(h)).toBe(true);
  });
});
