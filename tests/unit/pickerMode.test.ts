/**
 * Picker mode, the default (QA round 2, gestures F17): the index starts by
 * image distance (gated by the classifier), holds through brief openings,
 * and lets go after a sustained opening. Synthetic hands for the rules; the
 * held-out pinch tests (laptop-2, phone-2) for the numbers, with the shipped
 * `new` tracking, so a change to the default mode can't regress silently.
 */
import { describe, expect, it, vi } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import { PinchTracker, type PinchInput } from '../../src/gestures/pinch';
import type { HandFrame } from '../../src/tracking/types';
import { evaluate } from '../helpers/pinchEval';
import { loadFixture } from '../helpers/fixtures';
import { useProfile } from '../helpers/profile';
import { OPEN_HAND, pinching } from '../helpers/synthetic';

useProfile('new');
vi.setConfig({ testTimeout: 60_000 });

const ASPECT = 4 / 3;
const picker = () => {
  const t = new PinchTracker();
  t.setPicker(true);
  return t;
};
const input = (hand: HandFrame): PinchInput[] => [{ id: 1, hand, status: 'tracked' }];

describe('picker mode: the index pinch', () => {
  const closed = pinching(OPEN_HAND, 'index');

  it('starts on a touching index, holds through one open frame, and lets go after a sustained opening', () => {
    const p = picker();
    let t = 0;
    for (; t < 300; t += 33) p.update(input(closed), t, ASPECT);
    expect(p.update(input(closed), t, ASPECT).get(1)?.finger).toBe('index');
    t += 33;
    // One open frame (a tracking glitch): still held.
    expect(p.update(input(OPEN_HAND), t, ASPECT).get(1)?.finger).toBe('index');
    for (let k = 0; k < 3; k++) expect(p.update(input(closed), (t += 33), ASPECT).get(1)?.finger).toBe('index');
    // Opened for good: released within the sustained-opening time plus a couple of frames.
    const from = (t += 33);
    let released: number | null = null;
    for (; t < from + 1500; t += 33) {
      if (p.update(input(OPEN_HAND), t, ASPECT).get(1)?.finger === null) {
        released = t;
        break;
      }
    }
    expect(released).not.toBeNull();
    expect(released! - from).toBeGreaterThanOrEqual(GESTURES.pinch.release.holdMs);
    expect(released! - from).toBeLessThanOrEqual(GESTURES.pinch.release.holdMs + 200);
  });

  it('an open hand never starts a pinch', () => {
    const p = picker();
    for (let t = 0; t < 2000; t += 33) expect(p.update(input(OPEN_HAND), t, ASPECT).get(1)?.finger ?? null).toBeNull();
  });
});

describe('picker mode on the held-out pinch tests (shipped tracking)', () => {
  // Measured with this code (one file each, so higher than the pooled rates in docs/history/qa/round1-results.md); limits a
  // little past them.
  it.each([
    ['pinch-test/laptop-2', { palm: 0.9, back: 0.85 }, 2.8], // 2.60 false pinches/min
    ['pinch-test/phone-2', { palm: 0.9, back: 0.85 }, 2.8], // 2.55
  ] as const)('%s: index recall per view and false pinches per minute', (name, minRecall, maxFalse) => {
    const r = evaluate(loadFixture(name), picker());
    for (const view of ['palm', 'back'] as const) {
      const c = r.cells[`index|${view}`]!;
      expect(c.correctMs / c.ms, `${name} index ${view}`).toBeGreaterThanOrEqual(minRecall[view]);
    }
    const f = Object.values(r.falses).reduce((a, x) => ({ ms: a.ms + x.ms, onsets: a.onsets + x.onsets }), { ms: 0, onsets: 0 });
    expect(f.onsets / (f.ms / 60000), `${name} false pinches/min`).toBeLessThanOrEqual(maxFalse);
  });
});
