/**
 * Locks in the pinch results on the Round 2 pinch-test recordings
 * (tests/fixtures/pinch-test/, PLAN.md, Pinch detection). Fails if any number
 * gets worse than the tuned result by more than a small margin. The shipped
 * classifier was trained on these recordings, so these are not held-out
 * numbers (those are in scripts/train-pinch.last.txt); this test catches
 * regressions in the features, the temporal rules, tracking and the point
 * pose. After retraining or retuning on purpose, update TUNED.
 */
import { describe, expect, it } from 'vitest';
import { PinchTracker } from '../../src/gestures/pinch';
import { evaluate, summarise } from '../helpers/pinchEval';
import { loadPinchTest } from '../helpers/pinchReport';

/** Recall % per finger|orientation, false pinches per minute, pointing %, from the tuned run. */
const TUNED = {
  laptop: {
    recall: {
      'index|palm': 100, 'middle|palm': 100, 'ring|palm': 100, 'pinky|palm': 100,
      // Round 3 (contact landmarks, calibrated model): side-on index 13 → 46, pinky 100 → 89; back-on pinky 82 → 100.
      // Round 2b (3D check side-on, GESTURES.pinch.depth, and the score raise for ring and pinky): pinky 89 → 80.
      'index|side': 46, 'middle|side': 35, 'ring|side': 60, 'pinky|side': 80,
      'index|back': 100, 'middle|back': 100, 'ring|back': 100, 'pinky|back': 100,
    },
    // Round 3: 0.7 → 1.4 (two pinch onsets in "open hand" steps instead of one; not checked whether the person was already starting the next pinch).
    falsePerMin: 1.4,
    pointing: 85,
  },
  phone: {
    recall: {
      'index|palm': 100, 'middle|palm': 100, 'ring|palm': 100, 'pinky|palm': 100,
      // Round 2b: ring 45 → 0. The phone reads these side-on ring pinches as palm-on with a 3D gap over 1 palm
      // length, which the 3D check refuses (the price of no pinch from overlap in the picture alone).
      'index|side': 100, 'middle|side': 56, 'ring|side': 0, 'pinky|side': 45,
      'index|back': 100, 'middle|back': 100, 'ring|back': 100, 'pinky|back': 100,
    },
    falsePerMin: 0.7,
    pointing: 89,
  },
} as const;

const MARGIN = { recall: 5, wrong: 5, falsePerMin: 0.75, pointing: 3, delayMs: 150 };

describe('pinch regression on the pinch-test recordings', () => {
  for (const device of ['laptop', 'phone'] as const) {
    it(`${device}: recall, wrong finger, false pinches, delay and pointing stay at the tuned level`, () => {
      const s = summarise(evaluate(loadPinchTest(device), new PinchTracker()));
      const t = TUNED[device];
      for (const [cell, tuned] of Object.entries(t.recall)) {
        const c = s.cells[cell];
        expect(c, cell).toBeDefined();
        expect(c!.recall, `${device} ${cell} recall`).toBeGreaterThanOrEqual(tuned - MARGIN.recall);
        // Side-on, the fingers hide each other: laptop side-on middle is read as index 29% of the time (Round 3; was under 20).
        expect(c!.wrong, `${device} ${cell} wrong finger`).toBeLessThanOrEqual(cell.endsWith('side') ? 30 : MARGIN.wrong);
        if (!cell.endsWith('side') && Number.isFinite(c!.delay)) expect(c!.delay, `${device} ${cell} delay`).toBeLessThanOrEqual(MARGIN.delayMs + 60);
      }
      expect(s.falsePerMin, `${device} false pinches per minute`).toBeLessThanOrEqual(t.falsePerMin + MARGIN.falsePerMin);
      for (const k of ['point', 'point-flick', 'swipe'] as const) expect(s.falses[k]!.onsets, `${device} false pinches while ${k}`).toBe(0);
      expect(s.pointing, `${device} pointing`).toBeGreaterThanOrEqual(t.pointing - MARGIN.pointing);
    });
  }
});
