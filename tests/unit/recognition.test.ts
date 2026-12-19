/**
 * Recognition regression tests on the real recordings (Round 2), with the
 * tracking configurations (tracking/profiles.ts): most tests pin the tuned
 * numbers; the default, new, has its own block. Numbers from
 * `npm run ablation` (scripts/ablation.last.txt); PLAN.md, Tracking
 * configuration. Phantoms are judged by tests/helpers/phantomJudge.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { type LandmarkRecording } from '../../src/dev/recordingFormat';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { evaluateTracking, pinchResults, type CropSource } from '../helpers/trackEval';
import { useProfile } from '../helpers/profile';
import { loadFixture } from '../helpers/fixtures';

const load = (path: string): LandmarkRecording => loadFixture(path);
/** The tuned configuration runs no crop searches: hands the recordings got from crops are left out. */
const NO_CROPS: ReadonlySet<CropSource> = new Set();
const ALL_CROPS: ReadonlySet<CropSource> = new Set(['refind', 'seed', 'zoom']);
const FILES = ['angles/laptop', 'angles/phone', 'pinch-test/laptop-2', 'pinch-test/phone-2', 'pinch-test/laptop', 'pinch-test/phone', 'quality/laptop-480-gpu', 'quality/phone-480-gpu'];

useProfile('tuned');
// Whole recordings run through tracking: allow time when the suite runs in parallel.
vi.setConfig({ testTimeout: 60_000 });

describe('phantom hands (a hand shown where there is none)', () => {
  it('none on any recording, but one borderline track on the laptop Pinch test 2 (Round 1.5: 0.8/min laptop, 12/min phone)', () => {
    const tally: Record<string, number> = {};
    for (const f of FILES) {
      const r = evaluateTracking(load(f), NO_CROPS);
      tally[f] = Math.round(r.phantomsPerMin * r.minutes);
    }
    // laptop-2, 263.5–266.3 s, "point and flick" with both hands: 12 of its detections look real, 14 not (PLAN.md).
    expect(tally).toEqual({ ...Object.fromEntries(FILES.map((f) => [f, 0])), 'pinch-test/laptop-2': 1 });
  });

  it('the Round 1.5 settings (crops, no confirmation) show many more on the phone: what this round fixed', () => {
    applyProfile(PROFILES.current);
    const r = evaluateTracking(load('pinch-test/phone-2'), ALL_CROPS);
    expect(r.phantomsPerMin).toBeGreaterThan(5);
  });
});

describe('the default (new, Round 2b): plain MediaPipe plus duplicate dropping, the left/right tie-break and fast coasting', () => {
  it('fewer phantom hands than MediaPipe alone (0.5/min vs 2.1/min on these recordings), as many frames tracked, no more id changes', () => {
    let phNew = 0;
    let phBase = 0;
    for (const f of FILES) {
      applyProfile(PROFILES.new);
      const n = evaluateTracking(load(f), NO_CROPS);
      applyProfile(PROFILES.baseline);
      const b = evaluateTracking(load(f), NO_CROPS);
      phNew += n.phantomsPerMin * n.minutes;
      phBase += b.phantomsPerMin * b.minutes;
      expect(n.trackedShare, f).toBeGreaterThanOrEqual(b.trackedShare - 0.01);
      expect(n.idChanges, f).toBeLessThanOrEqual(b.idChanges);
    }
    expect(Math.round(phNew)).toBeLessThanOrEqual(11);
    expect(phNew).toBeLessThan(phBase / 3);
  });
});

describe('real hands are kept', () => {
  it.each([
    ['laptop', { palm: 1, 'thumb-side': 1, back: 1, 'pinky-side': 0.85, 'fingers-at-camera': 1, 'tilt-up': 1, 'tilt-down': 1, 'palm+pinch': 1, 'thumb-side+pinch': 1, 'back+pinch': 0.55, 'pinky-side+pinch': 1, 'fingers-at-camera+pinch': 1, 'tilt-up+pinch': 1, 'tilt-down+pinch': 0.75 }],
    ['phone', { palm: 1, 'thumb-side': 1, back: 1, 'pinky-side': 1, 'fingers-at-camera': 1, 'tilt-up': 1, 'tilt-down': 1, 'palm+pinch': 1, 'thumb-side+pinch': 1, 'back+pinch': 1, 'pinky-side+pinch': 1, 'fingers-at-camera+pinch': 1, 'tilt-up+pinch': 1, 'tilt-down+pinch': 1 }],
  ] as const)('%s Angles test: the hand tracked at every angle (share of frames, at least)', (device, min) => {
    const r = evaluateTracking(load(`angles/${device}`), NO_CROPS);
    const got = Object.fromEntries(Object.entries(r.perAngle).map(([a, v]) => [a, v.tracked]));
    for (const [angle, m] of Object.entries(min)) expect(got[angle], angle).toBeGreaterThanOrEqual(m - 0.01);
  });

  it.each(['laptop', 'phone'])('%s: as many frames tracked as MediaPipe alone (baseline), and fewer dropped hands', (device) => {
    const recs = [load(`angles/${device}`), load(`pinch-test/${device}-2`)];
    const tuned = recs.map((r) => evaluateTracking(r, NO_CROPS));
    applyProfile(PROFILES.baseline);
    const base = recs.map((r) => evaluateTracking(r, NO_CROPS));
    tuned.forEach((t, i) => {
      expect(t.trackedShare).toBeGreaterThanOrEqual(base[i]!.trackedShare - 0.01);
      expect(t.idChanges).toBeLessThanOrEqual(base[i]!.idChanges);
    });
  });
});

describe('pinch results (Pinch test 2)', () => {
  // Share of pinch hold time read as the right finger, per orientation; wrong finger overall. The model is the shipped
  // one (retraining did not help, PLAN.md). Side-on is poor: MediaPipe's landmarks mostly do not show the pinch.
  it.each([
    // Round 2b: laptop side 0.18 → 0.03 and missed steps 16 → 18, the 3D check (GESTURES.pinch.depth): side-on wrong
    // finger went to 0 instead.
    // Round 3: missed 18 → 19, the orientation guards (GESTURES.pinch.orientation): the left/right lock reads palm/back
    // right more often (scripts/qa/round3-orient.txt), but the classifier was trained on the unguarded readings, and
    // one more step is missed here. The palm↔back jump guard is off since QA round 2 (it cost laptop palm 0.86 → 0.72).
    ['laptop', { palm: 0.74, side: 0.03, back: 0.73 }, 0.07, 19],
    ['phone', { palm: 0.66, side: 0.03, back: 0.84 }, 0.09, 19],
  ] as const)('%s', (device, recall, wrong, missed) => {
    const r = pinchResults(load(`pinch-test/${device}-2`), NO_CROPS);
    for (const [o, m] of Object.entries(recall)) expect(r[o]!.recall, o).toBeGreaterThanOrEqual(m);
    expect(r.all!.wrong).toBeLessThanOrEqual(wrong);
    expect(r.all!.missed).toBeLessThanOrEqual(missed);
  });
});
