/**
 * Recognition regression tests on the real recordings, with the app's tracking: the numbers are what it measures now.
 * Phantoms are judged by tests/helpers/phantomJudge.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { evaluateTracking, pinchResults } from '../helpers/trackEval';
import { loadFixture } from '../helpers/fixtures';

// Whole recordings run through tracking: allow time when the suite runs in parallel.
vi.setConfig({ testTimeout: 60_000 });

describe('tracking on every recording', () => {
  // Phantom hands shown (a hand where there is none), new ids (each a dropped hand), and the share of time the asked
  // hand is tracked.
  it.each([
    ['angles/laptop', 0, 12, 0.95],
    ['angles/phone', 1, 1, 0.99],
    ['pinch-test/laptop', 0, 0, 0.99],
    ['pinch-test/laptop-2', 0, 4, 0.99],
    ['pinch-test/phone', 1, 1, 0.96],
    ['pinch-test/phone-2', 0, 0, 0.99],
    ['quality/laptop-480-gpu', 0, 0, 0.99],
    ['quality/phone-480-gpu', 0, 2, 0.99],
  ] as const)('%s: at most %i phantom hands and %i new ids, tracked at least %f of the time', (name, phantoms, ids, tracked) => {
    const r = evaluateTracking(loadFixture(name));
    expect(r.phantoms).toBeLessThanOrEqual(phantoms);
    expect(r.idChanges).toBeLessThanOrEqual(ids);
    expect(r.trackedShare).toBeGreaterThanOrEqual(tracked);
  });
});

describe('real hands are kept', () => {
  it.each([
    ['laptop', { palm: 1, 'thumb-side': 1, back: 1, 'pinky-side': 0.85, 'fingers-at-camera': 1, 'tilt-up': 1, 'tilt-down': 1, 'palm+pinch': 1, 'thumb-side+pinch': 1, 'back+pinch': 0.55, 'pinky-side+pinch': 1, 'fingers-at-camera+pinch': 1, 'tilt-up+pinch': 1, 'tilt-down+pinch': 0.75 }],
    ['phone', { palm: 1, 'thumb-side': 1, back: 1, 'pinky-side': 1, 'fingers-at-camera': 1, 'tilt-up': 1, 'tilt-down': 1, 'palm+pinch': 1, 'thumb-side+pinch': 1, 'back+pinch': 1, 'pinky-side+pinch': 1, 'fingers-at-camera+pinch': 1, 'tilt-up+pinch': 1, 'tilt-down+pinch': 1 }],
  ] as const)('%s Angles test: the hand tracked at every angle (share of frames, at least)', (device, min) => {
    const r = evaluateTracking(loadFixture(`angles/${device}`));
    const got = Object.fromEntries(Object.entries(r.perAngle).map(([a, v]) => [a, v.tracked]));
    for (const [angle, m] of Object.entries(min)) expect(got[angle], angle).toBeGreaterThanOrEqual(m - 0.01);
  });
});

describe('pinch results (Pinch test 2)', () => {
  // Share of pinch hold time read as the right finger, per orientation; wrong finger overall. Side-on is poor: MediaPipe's landmarks mostly do not show the pinch.
  it.each([
    ['laptop', { palm: 0.74, side: 0.03, back: 0.73 }, 0.07, 19],
    ['phone', { palm: 0.66, side: 0.03, back: 0.84 }, 0.09, 19],
  ] as const)('%s', (device, recall, wrong, missed) => {
    const r = pinchResults(loadFixture(`pinch-test/${device}-2`));
    for (const [o, m] of Object.entries(recall)) expect(r[o]!.recall, o).toBeGreaterThanOrEqual(m);
    expect(r.all!.wrong).toBeLessThanOrEqual(wrong);
    expect(r.all!.missed).toBeLessThanOrEqual(missed);
  });
});
