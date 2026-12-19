import { describe, expect, it } from 'vitest';
import { SIDE_HINT, SideOnHint } from '../../src/gestures/sideHint';
import { PinchTracker, type PinchState } from '../../src/gestures/pinch';
import type { Facing } from '../../src/gestures/handPose';
import { HandPersistence } from '../../src/tracking/coasting';
import { loadPinchTest } from '../helpers/pinchReport';
import { stepBounds } from '../helpers/pinchEval';

const st = (best: number, orientation: Facing, finger: PinchState['finger'] = null) =>
  ({ finger, scores: { index: best, middle: 0, ring: 0, pinky: 0 }, orientation }) as unknown as PinchState;

/** One attempt: the score rises to `peak` for 300 ms and falls back; returns whether the hint shows at the end. */
function attempt(h: SideOnHint, t0: number, peak: number, o: Facing, pinched = false): boolean {
  let on = false;
  for (let t = t0; t < t0 + 300; t += 33) on = h.update(t, [{ id: 1, pinch: st(peak, o, pinched ? 'index' : null) }]);
  return h.update(t0 + 330, [{ id: 1, pinch: st(0.02, o) }]) || on;
}

describe('side-on hint', () => {
  it('shows after 2 near misses in a row side-on, not after 1', () => {
    const h = new SideOnHint();
    expect(attempt(h, 0, 0.4, 'side')).toBe(false);
    expect(attempt(h, 1000, 0.4, 'side')).toBe(true);
    // Shown for 4 s, then hidden.
    expect(h.update(1330 + SIDE_HINT.showMs + 10, [])).toBe(false);
  });

  it('a pinch that works, or a near miss palm-on, starts the count over; tiny wiggles are not attempts', () => {
    const h = new SideOnHint();
    attempt(h, 0, 0.4, 'side');
    expect(attempt(h, 1000, 0.9, 'side', true)).toBe(false);
    expect(attempt(h, 2000, 0.4, 'side')).toBe(false);
    expect(attempt(h, 3000, 0.4, 'palm')).toBe(false);
    expect(attempt(h, 4000, 0.4, 'side')).toBe(false);
    expect(attempt(h, 5000, 0.25, 'side')).toBe(false); // below nearFrom: not an attempt
    expect(attempt(h, 6000, 0.4, 'side')).toBe(true);
  });

  it('a resting hand hovering near 0.2 still ends an attempt; one held up for 2.5 s without a pinch is a miss too', () => {
    const h = new SideOnHint();
    // Rise to 0.45, fall back to a 0.21 rest (below 60% of the peak): a miss.
    const rise = (t0: number) => {
      for (let t = t0; t < t0 + 300; t += 33) h.update(t, [{ id: 1, pinch: st(0.45, 'side') }]);
      let on = false;
      for (let t = t0 + 300; t < t0 + 900; t += 33) on = h.update(t, [{ id: 1, pinch: st(0.21, 'side') }]) || on;
      return on;
    };
    expect(rise(0)).toBe(false);
    expect(rise(1000)).toBe(true);
    // Stuck at 0.5 for 3 s, twice (dropping in between): the second time shows it (a fresh hint object).
    const g = new SideOnHint();
    let on = false;
    for (const t0 of [0, 4000]) {
      for (let t = t0; t < t0 + 3000; t += 33) on = g.update(t, [{ id: 1, pinch: st(0.5, 'side') }]) || on;
      g.update(t0 + 3033, [{ id: 1, pinch: st(0.05, 'side') }]);
    }
    expect(on).toBe(true);
  });

  it('ignores a hand cut off at the image edge or with fingers not seen clearly', () => {
    const h = new SideOnHint();
    const edge = (best: number) => ({ ...st(best, 'side'), uncertain: true, uncertainWhy: 'edge' }) as unknown as PinchState;
    for (const t0 of [0, 1000, 2000]) {
      for (let t = t0; t < t0 + 300; t += 33) expect(h.update(t, [{ id: 1, pinch: edge(0.4) }])).toBe(false);
      expect(h.update(t0 + 330, [{ id: 1, pinch: edge(0.02) }])).toBe(false);
    }
  });

  it('at most once every 3 minutes', () => {
    const h = new SideOnHint();
    attempt(h, 0, 0.4, 'side');
    expect(attempt(h, 1000, 0.4, 'side')).toBe(true);
    let t = 10_000;
    for (; t < 1330 + SIDE_HINT.everyMs - 5000; t += 1000) expect(attempt(h, t, 0.4, 'side'), `t ${t}`).toBe(false);
    for (; t < 1330 + SIDE_HINT.everyMs + 5000; t += 1000) if (attempt(h, t, 0.4, 'side')) return;
    throw new Error('hint did not show again after 3 minutes');
  });

  it('on the phone pinch test, it shows during the side-on steps and never during palm-on steps', () => {
    const rec = loadPinchTest('phone');
    const b = stepBounds(rec);
    const hp = new HandPersistence({ imageSize: () => rec.source });
    const pt = new PinchTracker();
    const h = new SideOnHint();
    const shownIn = new Set<string>();
    for (const f of rec.frames) {
      const hands = hp.update(f.hands, f.t);
      const states = pt.update(hands.map((x) => ({ id: x.id, hand: x.hand, status: x.status })), f.t, rec.source.width / rec.source.height);
      const on = h.update(f.t, hands.filter((x) => x.status === 'tracked').map((x) => ({ id: x.id, pinch: states.get(x.id)! })));
      if (on && f.label && b.has(f.label.step)) shownIn.add(f.label.orientation ?? f.label.kind);
    }
    expect(shownIn.has('side')).toBe(true);
    expect(shownIn.has('palm')).toBe(false);
  });
});
