/**
 * Hidden fingers: the "uncertain" state (GESTURES.pinch.uncertain, pinch.ts,
 * point.ts) and the landmark consistency it reads (frameCheck.ts).
 *
 * With one camera, fingers hide each other at some angles and MediaPipe
 * guesses them: the landmarks stop matching the hand's own shape for a few
 * frames. Then a held pinch is not released and pointing does not end, for
 * at most `holdMs`; consistent frames release as before, and nothing ever
 * starts because of it.
 */
import { describe, expect, it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import { HandPinch, PinchTracker, isFlat, type PinchState } from '../../src/gestures/pinch';
import { HandPersistence } from '../../src/tracking/coasting';
import { LandmarkConsistency, knucklesInOrder, landmarksOutside, tipsOutside } from '../../src/tracking/frameCheck';
import { LM, type HandFrame } from '../../src/tracking/types';
import { OPEN_HAND, loadRecording, pinching, placed, pointingHand, rotated } from '../helpers/synthetic';
import { useProfile } from '../helpers/profile';

// These tests are about Round 1.5 mechanisms that the tuned configuration leaves off (bad-frame rules, longer and
// motion-aware coasting, matching extras, the hidden-finger hold): they run with the Round 1.5 settings.
useProfile('current');

const ASPECT = 4 / 3;
const U = GESTURES.pinch.uncertain;
/**
 * Synthetic hands: the temporal rules with the hand-tuned score (see pinch.test.ts), and the release rule these
 * timings were written for (score under `off` for `releaseMs`; Round 3's sustained-opening rule, release.mode
 * 'gap', is tested in pinch.test.ts and holds a pinch through hidden-finger frames by itself).
 */
const SCORE = { cfg: { ...GESTURES.pinch, detector: 'score' as const, release: { ...GESTURES.pinch.release, mode: 'score' as const } } };
const OFF = { cfg: { ...SCORE.cfg, uncertain: { ...U, enabled: false } } };
const HAND = placed(OPEN_HAND, 0.5, 0.7);
const PINCHED = pinching(HAND, 'index');

const clone = (h: HandFrame): HandFrame => ({
  landmarks: h.landmarks.map((p) => ({ ...p })),
  worldLandmarks: h.worldLandmarks.map((p) => ({ ...p })),
  handedness: { ...h.handedness },
});

/**
 * Fingers hidden: MediaPipe's guess for the middle, ring and pinky end bones
 * is 1.8× their length (world and image), on top of whatever the hand does.
 */
function guessed(h: HandFrame): HandFrame {
  const c = clone(h);
  for (const tip of [LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP]) {
    for (const key of ['worldLandmarks', 'landmarks'] as const) {
      const a = c[key][tip - 1]!;
      const b = c[key][tip]!;
      c[key][tip] = { x: a.x + (b.x - a.x) * 1.8, y: a.y + (b.y - a.y) * 1.8, z: key === 'worldLandmarks' ? a.z + (b.z - a.z) * 1.8 : b.z };
    }
  }
  return c;
}

/** Feeds `h` from `from` for `ms` at 30 fps; returns the last state and the time after it. */
function feed(p: HandPinch, h: HandFrame | ((t: number) => HandFrame), from: number, ms: number): { s: PinchState; t: number } {
  let s = p.state;
  let t = from;
  for (; t < from + ms; t += 33) s = p.update(typeof h === 'function' ? h(t) : h, 'tracked', t, ASPECT);
  return { s, t };
}

describe('landmark consistency (frameCheck.ts)', () => {
  const cfg = { boneChange: U.boneChange, warmupFrames: U.warmupFrames, resetAfter: U.resetAfter };
  const warm = (h: HandFrame) => {
    const c = new LandmarkConsistency(cfg);
    for (let i = 0; i < 5; i++) expect(c.update(h, U.suspectBones)).toBe(0);
    return c;
  };

  it('the same hand is consistent; so is the hand moved, turned, or with its world size misjudged', () => {
    const c = warm(HAND);
    expect(c.update(placed(HAND, 0.3, 0.5), U.suspectBones)).toBe(0);
    expect(c.update(rotated(HAND, 90, ASPECT), U.suspectBones)).toBe(0);
    const big = clone(HAND);
    big.worldLandmarks = big.worldLandmarks.map((p) => ({ x: p.x * 1.4, y: p.y * 1.4, z: p.z * 1.4 }));
    expect(c.update(big, U.suspectBones)).toBe(0);
  });

  it('a pinch or a release is consistent (fingers bend, bones keep their length)', () => {
    expect(warm(HAND).update(PINCHED, U.suspectBones)).toBeLessThan(U.suspectBones);
    expect(warm(PINCHED).update(HAND, U.suspectBones)).toBeLessThan(U.suspectBones);
  });

  it('guessed fingers (3 bones off) and knuckles out of order are inconsistent', () => {
    expect(warm(HAND).update(guessed(HAND), U.suspectBones)).toBeGreaterThanOrEqual(U.suspectBones);
    const swapped = clone(HAND);
    [swapped.worldLandmarks[LM.MIDDLE_MCP], swapped.worldLandmarks[LM.RING_MCP]] = [swapped.worldLandmarks[LM.RING_MCP]!, swapped.worldLandmarks[LM.MIDDLE_MCP]!];
    expect(knucklesInOrder(HAND)).toBe(true);
    expect(knucklesInOrder(swapped)).toBe(false);
    expect(warm(HAND).update(swapped, U.suspectBones)).toBeGreaterThanOrEqual(16);
  });

  it('learns only from consistent frames, and starts over after resetAfter inconsistent ones in a row (the hand really changed)', () => {
    const c = warm(HAND);
    const odd = guessed(HAND);
    for (let i = 0; i < U.resetAfter; i++) expect(c.update(odd, U.suspectBones)).toBeGreaterThanOrEqual(U.suspectBones);
    // Learning again from the new shape: consistent once warmed up.
    for (let i = 0; i < U.warmupFrames + 1; i++) c.update(odd, U.suspectBones);
    expect(c.update(odd, U.suspectBones)).toBe(0);
  });
});

describe('a held pinch through hidden-finger frames', () => {
  /** Pinch for 300 ms; then `bad` for `badMs` (open hand with guessed fingers: the score drops); then `after`. */
  function run(opts: typeof SCORE, badMs: number, after: HandFrame) {
    const p = new HandPinch(opts);
    let { t } = feed(p, PINCHED, 0, 300);
    expect(p.state.finger).toBe('index');
    const first = t;
    const during: (PinchState & { t: number })[] = [];
    for (const end = t + badMs; t < end; t += 33) during.push({ ...p.update(guessed(HAND), 'tracked', t, ASPECT), t });
    const r = feed(p, after, t, 200);
    return { p, first, during, after: r.s };
  }

  it('stays held for a 230 ms spell of inconsistent frames (released without the uncertain state)', () => {
    const { during, after } = run(SCORE, 230, PINCHED);
    expect(during.every((s) => s.finger === 'index')).toBe(true);
    expect(during.every((s) => s.uncertainWhy === 'landmarks')).toBe(true);
    // Uncertain from the moment a release would have happened (score low for releaseMs).
    expect(during.some((s) => s.uncertain)).toBe(true);
    expect(after.finger).toBe('index');
    expect(after.uncertain).toBe(false);
    expect(after.serial).toBe(1);
    expect(run(OFF, 230, PINCHED).during.at(-1)!.finger).toBeNull();
  });

  it('released on the first consistent frame after the spell when the fingers did open meanwhile', () => {
    const p = new HandPinch(SCORE);
    let { t } = feed(p, PINCHED, 0, 300);
    for (const end = t + 200; t < end; t += 33) p.update(guessed(HAND), 'tracked', t, ASPECT);
    expect(p.state.finger).toBe('index');
    expect(p.update(HAND, 'tracked', t, ASPECT).finger).toBeNull();
  });

  it(`held at most holdMs (${U.holdMs} ms) from the first inconsistent frame, then the usual rules apply`, () => {
    const { first, during } = run(SCORE, 600, PINCHED);
    const released = during.find((s) => s.finger === null)!;
    expect(during.filter((s) => s.t > released.t).every((s) => s.finger === null)).toBe(true);
    expect(released.t - first).toBeGreaterThanOrEqual(U.holdMs);
    expect(released.t - first).toBeLessThanOrEqual(U.holdMs + 33);
  });

  it('a consistent release is not delayed: same frame as with the uncertain state off', () => {
    // Time from the first open frame to the release.
    const releaseTime = (opts: typeof SCORE) => {
      const p = new HandPinch(opts);
      let { t } = feed(p, PINCHED, 0, 300);
      const opened = t;
      for (; t < 1000; t += 33) if (p.update(HAND, 'tracked', t, ASPECT).finger === null) return t - opened;
      return Infinity;
    };
    expect(releaseTime(SCORE)).toBe(releaseTime(OFF));
    expect(releaseTime(SCORE)).toBeLessThanOrEqual(GESTURES.pinch.releaseMs + 33);
  });

  it('a consistent release is not delayed in the real recordings either (every pinch ends on the same frame)', () => {
    for (const name of ['pinch-index', 'pinch-middle', 'pinch-ring', 'pinch-pinky', 'stretch', 'fist-palm']) {
      const rec = loadRecording(name);
      const ends = (cfg: typeof GESTURES.pinch) => {
        const hp = new HandPersistence({ imageSize: () => rec.source });
        const tracker = new PinchTracker({ cfg });
        const out: string[] = [];
        for (const f of rec.frames) {
          const hands = hp.update(f.hands, f.t);
          for (const [id, s] of tracker.update(hands.map((h) => ({ id: h.id, hand: h.hand, contact: h.contact, status: h.status })), f.t, rec.source.width / rec.source.height))
            out.push(`${f.t}:${id}:${s.finger}:${s.serial}`);
        }
        return out;
      };
      const on = ends(GESTURES.pinch);
      const off = ends({ ...GESTURES.pinch, uncertain: { ...U, enabled: false } });
      expect(on, name).toEqual(off);
    }
  });

  it('never makes a pinch: an open hand with hidden-finger frames never pinches', () => {
    const p = new HandPinch(SCORE);
    const s = feed(p, (t) => (Math.floor(t / 100) % 2 ? guessed(HAND) : HAND), 0, 2000).s;
    expect(s.finger).toBeNull();
    expect(s.serial).toBe(0);
  });

  it('works with the hold through rotation: a palm-on pinch turned side-on stays held through inconsistent frames, and a clear opening releases it', () => {
    // The score reads only the image (as in pinch.test.ts "hold through rotation").
    const IMAGE_ONLY = {
      cfg: {
        ...SCORE.cfg,
        weights: { palm: { world: 0, image: 1, pad: 0, curl: 0, motion: 0 }, side: { world: 0, image: 1, pad: 0, curl: 0, motion: 0 }, back: { world: 0, image: 1, pad: 0, curl: 0, motion: 0 } },
      },
    };
    const tight = pinching(HAND, 'index', 0.008, 0.02);
    const p = new HandPinch(IMAGE_ONLY);
    let t = 0;
    for (; t <= 400; t += 33) p.update(rotated(tight, 0, ASPECT), 'tracked', t, ASPECT);
    expect(p.state.finger).toBe('index');
    for (; t <= 700; t += 33) p.update(rotated(tight, (90 * (t - 400)) / 300, ASPECT), 'tracked', t, ASPECT);
    // Side-on, fingers guessed for 250 ms: held (the uncertain state, inside the hold through rotation).
    const states: PinchState[] = [];
    for (const end = t + 250; t < end; t += 33) states.push(p.update(guessed(rotated(tight, 90, ASPECT)), 'tracked', t, ASPECT));
    expect(states.every((s) => s.finger === 'index' && s.uncertainWhy === 'landmarks')).toBe(true);
    // Consistent again, the contact hidden from the image (thumb tip drawn away, 3D gap closed): the hold through
    // rotation keeps it, and the uncertain state is off.
    const hiddenContact = clone(rotated(tight, 90, ASPECT));
    hiddenContact.landmarks[LM.THUMB_TIP] = { ...hiddenContact.landmarks[LM.THUMB_TIP]!, y: hiddenContact.landmarks[LM.THUMB_TIP]!.y + 0.15 };
    for (const end = t + 600; t < end; t += 33) p.update(hiddenContact, 'tracked', t, ASPECT);
    expect(p.state.finger).toBe('index');
    expect(p.state.orientation).toBe('side');
    expect(p.state.heldThroughTurn).toBe(true);
    expect(p.state.uncertain).toBe(false);
    // Clearly open side-on: released by the rotation hold's own rule.
    for (const end = t + 300; t < end; t += 33) p.update(rotated(HAND, 90, ASPECT), 'tracked', t, ASPECT);
    expect(p.state.finger).toBeNull();
  });
});

describe('pointing through hidden-finger frames', () => {
  const POINT = placed(pointingHand(), 0.5, 0.7);

  it('a point with 250 ms of flicker frames (fingers guessed, shape lost) stays a point', () => {
    const p = new HandPinch(SCORE);
    let { t } = feed(p, POINT, 0, 400);
    expect(p.state.pointing).toBe(true);
    const during: PinchState[] = [];
    for (const end = t + 250; t < end; t += 33) during.push(p.update(guessed(HAND), 'tracked', t, ASPECT));
    expect(during.every((s) => s.pointing)).toBe(true);
    expect(during.some((s) => s.uncertain)).toBe(true);
    expect(during.every((s) => s.finger === null)).toBe(true);
    expect(feed(p, POINT, t, 200).s.pointing).toBe(true);
  });

  it('the same 250 ms with consistent landmarks (the fingers really opened) ends the point as usual', () => {
    const p = new HandPinch(SCORE);
    let { t } = feed(p, POINT, 0, 400);
    expect(p.state.pointing).toBe(true);
    let s = p.state;
    for (const end = t + 250; t < end; t += 33) s = p.update(HAND, 'tracked', t, ASPECT);
    expect(s.pointing).toBe(false);
    expect(s.uncertain).toBe(false);
  });

  it('flicker frames do not make a point', () => {
    const p = new HandPinch(SCORE);
    const s = feed(p, (t) => (Math.floor(t / 100) % 2 ? guessed(HAND) : HAND), 0, 1500).s;
    expect(s.pointing).toBe(false);
  });
});

describe('a hand cut off at the image edge', () => {
  /** The hand moved so its fingertips (and thumb tip) lie beyond the right edge of the image. */
  const cut = (h: HandFrame) => {
    const maxX = Math.max(...h.landmarks.map((p) => p.x));
    return placed(h, h.landmarks[0]!.x + (1.02 - maxX) + 0.04, h.landmarks[0]!.y);
  };

  it('counts landmarks and tips outside the image', () => {
    expect(landmarksOutside(HAND)).toBe(0);
    expect(tipsOutside(cut(HAND))).toBeGreaterThanOrEqual(U.edgeTips);
    // Wrist and palm out, fingertips in view: not cut off.
    const low = placed(HAND, 0.5, 1.08);
    expect(tipsOutside(low)).toBeLessThan(U.edgeTips);
    expect(landmarksOutside(low)).toBeGreaterThan(0);
  });

  it('nothing starts while cut off, and the scores read nothing', () => {
    const p = new HandPinch(SCORE);
    const s = feed(p, cut(PINCHED), 0, 1500).s;
    expect(s.finger).toBeNull();
    expect(s.uncertain).toBe(true);
    expect(s.uncertainWhy).toBe('edge');
    expect(Math.max(...Object.values(s.scores))).toBe(0);
  });

  it(`a held pinch is kept for edgeHoldMs (${U.edgeHoldMs} ms) while cut off, then ends; it comes back at once in view`, () => {
    const p = new HandPinch(SCORE);
    let { t } = feed(p, PINCHED, 0, 300);
    const from = t;
    for (; t < from + U.edgeHoldMs - 50; t += 33) p.update(cut(PINCHED), 'tracked', t, ASPECT);
    expect(p.state.finger).toBe('index');
    // Back in view, still pinching: held (and still the same pinch).
    expect(p.update(PINCHED, 'tracked', t, ASPECT).finger).toBe('index');
    expect(p.state.serial).toBe(1);
    // Cut off for longer than the hold: ends.
    t += 33;
    for (const s0 = t; t < s0 + U.edgeHoldMs + 100; t += 33) p.update(cut(PINCHED), 'tracked', t, ASPECT);
    expect(p.state.finger).toBeNull();
  });

  it('a pinch with only the wrist below the image is read as usual', () => {
    const low = (h: HandFrame) => placed(h, 0.5, 1.03);
    expect(tipsOutside(low(PINCHED))).toBeLessThan(U.edgeTips);
    expect(landmarksOutside(low(PINCHED))).toBeLessThan(U.edgeOutside);
    expect(feed(new HandPinch(SCORE), low(PINCHED), 0, 400).s.finger).toBe('index');
  });
});

describe('flat classifier readings', () => {
  it('isFlat: the top two classes within the gap and the top under the limit', () => {
    expect(isFlat({ none: 0.4, index: 0.35, middle: 0.15, ring: 0.05, pinky: 0.05 }, U.flatTop, U.flatGap)).toBe(true);
    expect(isFlat({ none: 0.7, index: 0.2, middle: 0.05, ring: 0.03, pinky: 0.02 }, U.flatTop, U.flatGap)).toBe(false);
    expect(isFlat({ none: 0.05, index: 0.55, middle: 0.45, ring: 0, pinky: 0 }, U.flatTop, U.flatGap)).toBe(false);
  });
});
