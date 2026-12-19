import { describe, expect, it } from 'vitest';
import { HandPinch, PinchTracker, baseThresholds, isFist, pinchDistance, pinchPoint } from '../../src/gestures/pinch';
import { combine, thresholds, weightsFor } from '../../src/gestures/pinchScore';
import { GESTURES } from '../../src/gestures/config';
import { HandPersistence } from '../../src/tracking/coasting';
import { HandPoseTracker } from '../../src/gestures/handPose';
import { CLASSES, type SharedModel } from '../../src/gestures/pinchModel';
import { OPEN_HAND, depthError, loadRecording, pinching, placed, rotated as rotatedAbout } from '../helpers/synthetic';

/** Feeds the same hand for `ms` at 30 fps; returns the last state. */
function hold(p: HandPinch, hand: typeof OPEN_HAND, from: number, ms: number, status: 'tracked' | 'coasting' = 'tracked') {
  let s = p.update(hand, status, from);
  for (let t = from + 33; t <= from + ms; t += 33) s = p.update(hand, status, t);
  return s;
}

const ASPECT = 4 / 3;

/**
 * The test hand turned about its wrist. Its wrist is at x = 0.23: turned 180°,
 * its fingertips would reach past the left edge of the image, where a hand
 * counts as cut off (GESTURES.pinch.uncertain). So it is first moved to the middle.
 */
const rotated = (h: typeof OPEN_HAND, deg: number, aspect: number) => rotatedAbout(placed(h, 0.5, 0.63), deg, aspect);

/**
 * The synthetic hands below (a real hand with a fingertip moved onto the
 * thumb) test the temporal rules and the hand-tuned score. They are not
 * natural enough for the learned classifier, which is tested on the real
 * recordings (below, and pinchModel.test.ts, pinchRegression.test.ts).
 */
// The timing tests below use the 2-frame / 100 ms stable rule.
const SCORE = { cfg: { ...GESTURES.pinch, detector: 'score' as const, stableFrames: 2, stableMs: 100 } };
/** The same with the release rule before Round 3 (score under `off` for `releaseMs`), for the tests of that rule. */
const SCORE_LEGACY = { cfg: { ...SCORE.cfg, release: { ...GESTURES.pinch.release, mode: 'score' as const } } };

describe('pinch score', () => {
  it('the open test hand scores near 0 for every finger', () => {
    for (const f of ['index', 'middle', 'ring', 'pinky'] as const) expect(pinchDistance(OPEN_HAND, f)).toBeGreaterThan(0.06);
    const s = hold(new HandPinch(SCORE), OPEN_HAND, 0, 300);
    for (const v of Object.values(s.scores)) expect(v).toBeLessThan(0.1);
    expect(s.finger).toBeNull();
  });

  it('a pinched finger scores high and is the only one chosen, for every finger', () => {
    for (const f of ['index', 'middle', 'ring', 'pinky'] as const) {
      const s = hold(new HandPinch(SCORE), pinching(OPEN_HAND, f), 0, 300);
      expect(s.finger, f).toBe(f);
      expect(s.scores[f]).toBeGreaterThan(0.7);
    }
  });

  it('thresholds: on above off (hysteresis), ring and pinky a little lower', () => {
    const i = thresholds('index');
    const r = thresholds('ring');
    // The classifier's levels: hysteresis too.
    const m = baseThresholds('index');
    expect(m.on).toBeGreaterThan(m.off);
    expect(i.on).toBeGreaterThan(i.off);
    expect(r.on).toBeLessThan(i.on);
    expect(r.off).toBeLessThan(i.off);
  });

  it('weights trust world distance most facing the camera, and the image, curl and motion more side-on or back-on', () => {
    const palm = weightsFor(1);
    const side = weightsFor(0);
    const back = weightsFor(-1);
    expect(palm.world).toBeGreaterThan(side.world);
    expect(side.world).toBeGreaterThan(back.world);
    for (const k of ['image', 'curl', 'motion'] as const) {
      expect(side[k]).toBeGreaterThanOrEqual(palm[k]);
      expect(back[k]).toBeGreaterThanOrEqual(side[k]);
    }
    expect(combine({ world: 1, image: 1, pad: 1, curl: 1, motion: 1 }, palm)).toBeCloseTo(1, 9);
  });

  it('a 2D distance that looks touching but a hand that is wide open in 3D is not a pinch (palm-on)', () => {
    // The thumb tip drawn over the index tip in the image, but 6 cm away in depth.
    const fake = depthError(OPEN_HAND, 4, 0);
    const h = structuredClone(fake);
    h.landmarks[4] = { ...h.landmarks[8]! };
    expect(hold(new HandPinch(SCORE), h, 0, 400).finger).toBeNull();
  });
});

describe('pinch at any hand angle (synthetic rotations of a real hand)', () => {
  /** Open for 300 ms, then the finger closes on the thumb over 150 ms and holds. */
  function closeAndHold(p: HandPinch, f: (typeof FINGERS_)[number], deg: number, mutate = (h: typeof OPEN_HAND) => h) {
    let s = p.update(mutate(rotated(OPEN_HAND, deg, ASPECT)), 'tracked', 0, ASPECT);
    for (let t = 33; t < 300; t += 33) s = p.update(mutate(rotated(OPEN_HAND, deg, ASPECT)), 'tracked', t, ASPECT);
    for (let t = 300; t <= 900; t += 33) {
      const k = Math.min(1, (t - 300) / 150);
      const gapM = 0.09 * (1 - k) + 0.008 * k;
      s = p.update(mutate(rotated(pinching(OPEN_HAND, f, gapM), deg, ASPECT)), 'tracked', t, ASPECT);
    }
    return s;
  }
  const FINGERS_ = ['index', 'middle', 'ring', 'pinky'] as const;

  for (const deg of [0, 45, 90, 135, 180]) {
    it(`${deg}°: each finger's pinch is found, and an open hand turning in place never pinches`, () => {
      for (const f of FINGERS_) expect(closeAndHold(new HandPinch(SCORE), f, deg).finger, `${f} at ${deg}°`).toBe(f);
      const p = new HandPinch(SCORE);
      let s = p.update(rotated(OPEN_HAND, deg, ASPECT), 'tracked', 0, ASPECT);
      for (let t = 33; t < 2000; t += 33) s = p.update(rotated(OPEN_HAND, deg + 20 * Math.sin(t / 300), ASPECT), 'tracked', t, ASPECT);
      expect(s.finger).toBeNull();
      expect(s.serial).toBe(0);
    });
  }

  it('side-on with the learned depth of the fingertip 4 cm wrong: still found (image, curl and motion carry it)', () => {
    const wrong = (h: typeof OPEN_HAND) => depthError(h, 8, 0.04);
    expect(closeAndHold(new HandPinch(SCORE), 'index', 90, wrong).finger).toBe('index');
  });

  it('orientation is reported with the pinch state', () => {
    expect(hold(new HandPinch(SCORE), rotated(OPEN_HAND, 0, ASPECT), 0, 200).orientation).toBe('palm');
    const p = new HandPinch(SCORE);
    let s = p.update(rotated(OPEN_HAND, 180, ASPECT), 'tracked', 0, ASPECT);
    for (let t = 33; t < 300; t += 33) s = p.update(rotated(OPEN_HAND, 180, ASPECT), 'tracked', t, ASPECT);
    expect(s.orientation).toBe('back');
  });
});

describe('pinch timing and rules', () => {
  it('counts only after the best finger has held for 2 frames and 100 ms, and shows it as pending meanwhile', () => {
    const p = new HandPinch(SCORE);
    const pinched = pinching(OPEN_HAND, 'middle');
    expect(p.update(pinched, 'tracked', 0).finger).toBeNull();
    expect(p.update(pinched, 'tracked', 90).pending?.finger).toBe('middle');
    expect(p.update(pinched, 'tracked', 105).finger).toBe('middle');
    expect(p.state.since).toBe(105);
  });

  it('frame-rate aware: at 8 fps a pinch counts on its 2nd frame (125 ms); at 60 fps it waits for 100 ms, not 2 frames', () => {
    const slow = new HandPinch(SCORE);
    const pinched = pinching(OPEN_HAND, 'index');
    expect(slow.update(pinched, 'tracked', 0).finger).toBeNull();
    expect(slow.update(pinched, 'tracked', 125).finger).toBe('index');
    const fast = new HandPinch(SCORE);
    let t = 0;
    for (; t <= 85; t += 17) expect(fast.update(pinched, 'tracked', t).finger, `t ${t}`).toBeNull();
    expect(fast.update(pinched, 'tracked', 102).finger).toBe('index');
  });

  it('fast motion: no new pinch starts while the hand moves fast; a held pinch stays held', () => {
    const p = new HandPinch(SCORE);
    const pinched = pinching(OPEN_HAND, 'index');
    // The hand sweeps across the image at about 0.04 of the frame per 33 ms frame (many hand sizes per second).
    let t = 0;
    for (; t <= 400; t += 33) p.update(placed(pinched, 0.2 + t / 800, 0.6), 'tracked', t);
    expect(p.state.speed).toBeGreaterThan(GESTURES.pinch.fastHandSizesPerS);
    expect(p.state.finger).toBeNull();
    // Still: it starts.
    for (; t <= 700; t += 33) p.update(placed(pinched, 0.7, 0.6), 'tracked', t);
    expect(p.state.finger).toBe('index');
    // Moving fast again while held: kept.
    for (; t <= 1000; t += 33) p.update(placed(pinched, 0.7 - (t - 700) / 800, 0.6), 'tracked', t);
    expect(p.state.finger).toBe('index');
  });

  it('ignores a passing touch shorter than 100 ms', () => {
    const p = new HandPinch(SCORE);
    p.update(OPEN_HAND, 'tracked', 0);
    p.update(pinching(OPEN_HAND, 'index'), 'tracked', 33);
    p.update(pinching(OPEN_HAND, 'index'), 'tracked', 66);
    expect(hold(p, OPEN_HAND, 99, 400).finger).toBeNull();
    expect(p.state.serial).toBe(0);
  });

  it('legacy rule (release.mode score): releases once the score stays under off for 80 ms', () => {
    const p = new HandPinch(SCORE_LEGACY);
    hold(p, pinching(OPEN_HAND, 'index'), 0, 300);
    expect(p.update(OPEN_HAND, 'tracked', 333).finger).toBe('index');
    expect(p.update(OPEN_HAND, 'tracked', 366).finger).toBe('index');
    expect(p.update(OPEN_HAND, 'tracked', 420).finger).toBeNull();
  });

  it(`releases only after the fingers are clearly open for ${GESTURES.pinch.release.holdMs} ms, never on one open frame`, () => {
    const holdMs = GESTURES.pinch.release.holdMs;
    // One open frame (a classifier dip, a bad frame) does not release.
    const p = new HandPinch(SCORE);
    hold(p, pinching(OPEN_HAND, 'index'), 0, 300);
    p.update(OPEN_HAND, 'tracked', 333);
    expect(hold(p, pinching(OPEN_HAND, 'index'), 366, 300).finger).toBe('index');
    expect(p.state.serial).toBe(1);
    // Open for good: still held just before holdMs, released after it, and "releasing" says how far along it is.
    const q = new HandPinch(SCORE);
    hold(q, pinching(OPEN_HAND, 'index'), 0, 300);
    const s1 = q.update(OPEN_HAND, 'tracked', 333);
    expect(s1.finger).toBe('index');
    expect(s1.slipping).toBe(true);
    let t = 366;
    for (; t < 333 + holdMs - 20; t += 33) expect(q.update(OPEN_HAND, 'tracked', t).finger).toBe('index');
    expect(q.state.releasing).toBeGreaterThan(0.5);
    for (; t <= 333 + holdMs + 70; t += 33) q.update(OPEN_HAND, 'tracked', t);
    expect(q.state.finger).toBeNull();
  });

  it('a brief tracking loss (coasting) does not release a held pinch', () => {
    const p = new HandPinch(SCORE);
    hold(p, pinching(OPEN_HAND, 'index'), 0, 300);
    expect(hold(p, pinching(OPEN_HAND, 'index'), 333, 400, 'coasting').finger).toBe('index');
    expect(hold(p, pinching(OPEN_HAND, 'index'), 766, 200).finger).toBe('index');
    expect(p.state.serial).toBe(1);
  });

  it('Simple mode: a two-finger touch counts as one finger only when that finger clearly dominates (the margin decides)', () => {
    // Index right on the thumb; middle only halfway there.
    const dominant = pinching(pinching(OPEN_HAND, 'middle', 0.05, 0.55), 'index');
    const s = hold(new HandPinch(SCORE), dominant, 0, 400);
    expect(s.scores.index - s.scores.middle).toBeGreaterThanOrEqual(0.12);
    expect(s.finger).toBe('index');
    // Both right on the thumb: about equal, so no pinch and no string.
    const equal = hold(new HandPinch(SCORE), pinching(OPEN_HAND, ['index', 'middle']), 0, 400);
    expect(Math.abs(equal.scores.index - equal.scores.middle)).toBeLessThan(0.12);
    expect(equal.finger).toBeNull();
  });

  it('Simple mode: two fingers on the thumb together fail the margin and start nothing; a held finger stays held', () => {
    const p = new HandPinch(SCORE);
    expect(hold(p, pinching(OPEN_HAND, ['index', 'middle']), 0, 400).finger).toBeNull();
    const q = new HandPinch(SCORE);
    hold(q, pinching(OPEN_HAND, 'index'), 0, 300);
    expect(hold(q, pinching(OPEN_HAND, ['index', 'middle']), 300, 300).finger).toBe('index');
  });

  it('coasting: no new pinch starts, and a held pinch is kept until the hand is gone', () => {
    const p = new HandPinch(SCORE);
    expect(hold(p, pinching(OPEN_HAND, 'index'), 0, 300, 'coasting').finger).toBeNull();
    hold(p, pinching(OPEN_HAND, 'index'), 300, 300);
    expect(hold(p, OPEN_HAND, 600, 300, 'coasting').finger).toBe('index');

    const tracker = new PinchTracker(SCORE);
    for (let t = 0; t <= 300; t += 33) tracker.update([{ id: 1, hand: pinching(OPEN_HAND, 'index'), status: 'tracked' }], t);
    expect(tracker.update([{ id: 1, hand: OPEN_HAND, status: 'coasting' }], 333).get(1)!.finger).toBe('index');
    tracker.update([], 366);
    expect(tracker.update([{ id: 1, hand: OPEN_HAND, status: 'tracked' }], 400).get(1)!.finger).toBeNull();
  });

  it('places the pinch point between the thumb tip and the fingertip', () => {
    const h = pinching(OPEN_HAND, 'index');
    const p = pinchPoint(h, 'index');
    expect(p.x).toBeCloseTo((h.landmarks[4]!.x + h.landmarks[8]!.x) / 2, 9);
  });
});

describe('hold through rotation', () => {
  // The score reads only the image here (all weight on the image signal), so a contact hidden side-on (the
  // tracked thumb tip drawn away from the fingertip while the 3D gap stays closed) drops the score, as it does
  // with real side-on landmarks.
  const IMAGE_ONLY = {
    cfg: {
      ...GESTURES.pinch,
      detector: 'score' as const,
      weights: { palm: { world: 0, image: 1, pad: 0, curl: 0, motion: 0 }, side: { world: 0, image: 1, pad: 0, curl: 0, motion: 0 }, back: { world: 0, image: 1, pad: 0, curl: 0, motion: 0 } },
    },
  };
  const IMAGE_LEGACY = { cfg: { ...IMAGE_ONLY.cfg, release: { ...GESTURES.pinch.release, mode: 'score' as const } } };
  const PINCHED = pinching(OPEN_HAND, 'index', 0.008, 0.02);
  /** The image hand size of a hand (image units). */
  const imageSize = (h: typeof OPEN_HAND) => {
    const pose = new HandPoseTracker();
    let s = pose.update(h, ASPECT);
    for (let i = 0; i < 5; i++) s = pose.update(h, ASPECT);
    return s.scale * s.size;
  };
  /** The hand at `deg`, with the image thumb tip drawn `k` hand sizes away from where it is (3D unchanged). */
  const hidden = (h: typeof OPEN_HAND, deg: number, k: number) => {
    const r = rotated(h, deg, ASPECT);
    const c = structuredClone(r);
    c.landmarks[4] = { ...c.landmarks[4]!, y: c.landmarks[4]!.y + k * imageSize(r) };
    return c;
  };
  /** Pinch palm-on for 400 ms, then turn to side-on over 300 ms; returns the time reached. */
  function pinchThenTurn(p: HandPinch, end: number): number {
    let t = 0;
    for (; t <= 400; t += 33) p.update(rotated(PINCHED, 0, ASPECT), 'tracked', t, ASPECT);
    expect(p.state.finger).toBe('index');
    expect(p.state.orientation).toBe('palm');
    for (; t <= 700; t += 33) p.update(rotated(PINCHED, (end * (t - 400)) / 300, ASPECT), 'tracked', t, ASPECT);
    return t;
  }

  it('a pinch started palm-on stays held when the hand turns side-on and the contact is hidden', () => {
    const p = new HandPinch(IMAGE_ONLY);
    let t = pinchThenTurn(p, 90);
    for (; t <= 2000; t += 33) p.update(hidden(PINCHED, 90, 0.5), 'tracked', t, ASPECT);
    expect(p.state.orientation).toBe('side');
    expect(p.state.scores.index).toBeLessThan(p.state.thresholds.index.off);
    expect(p.state.finger).toBe('index');
    expect(p.state.heldThroughTurn).toBe(true);
    expect(p.state.serial).toBe(1);
  });

  it('… and is released side-on once the fingers clearly open (gap wide in the image and in 3D)', () => {
    const p = new HandPinch(IMAGE_ONLY);
    let t = pinchThenTurn(p, 90);
    for (; t <= 1000; t += 33) p.update(hidden(PINCHED, 90, 0.5), 'tracked', t, ASPECT);
    expect(p.state.finger).toBe('index');
    const opened = t;
    for (; t <= opened + 200; t += 33) p.update(hidden(OPEN_HAND, 90, 0.9), 'tracked', t, ASPECT);
    expect(p.state.finger).toBeNull();
    expect(p.state.heldThroughTurn).toBe(false);
  });

  it('… and is released after rotationHold.maxMs at most (a safety if the opening is never seen)', () => {
    const p = new HandPinch(IMAGE_ONLY);
    let t = pinchThenTurn(p, 90);
    const turned = t;
    for (; t <= turned + GESTURES.pinch.rotationHold.maxMs + 200; t += 33) p.update(hidden(PINCHED, 90, 0.5), 'tracked', t, ASPECT);
    expect(p.state.finger).toBeNull();
  });

  it('legacy rule: a pinch started side-on is released as usual when its score drops (no hold)', () => {
    const p = new HandPinch(IMAGE_LEGACY);
    let t = 0;
    for (; t <= 400; t += 33) p.update(rotated(PINCHED, 90, ASPECT), 'tracked', t, ASPECT);
    expect(p.state.finger).toBe('index');
    expect(p.state.orientation).toBe('side');
    const from = t;
    for (; t <= from + 200; t += 33) p.update(hidden(PINCHED, 90, 0.5), 'tracked', t, ASPECT);
    expect(p.state.finger).toBeNull();
  });

  it('legacy rule: palm-on, a dropping score releases as usual (the hold is only for a turn to side-on)', () => {
    const p = new HandPinch(IMAGE_LEGACY);
    let t = 0;
    for (; t <= 400; t += 33) p.update(rotated(PINCHED, 0, ASPECT), 'tracked', t, ASPECT);
    const from = t;
    for (; t <= from + 200; t += 33) p.update(hidden(PINCHED, 0, 0.5), 'tracked', t, ASPECT);
    expect(p.state.finger).toBeNull();
  });

  it('with the classifier: a sure "no pinch" and some widening release it side-on', () => {
    // A toy classifier on one feature, the image gap to the finger's pad: sure of a pinch below 0.2 hand sizes,
    // sure of "no pinch" above it.
    const model: SharedModel = { kind: 'shared', features: ['padI'], classes: [...CLASSES], mean: [0.3], std: [0.1], w: [-8], v: [0], u: [0], bias: [0, 0, 0, 0] };
    const p = new HandPinch({ model });
    let t = pinchThenTurn(p, 90);
    const turned = t;
    for (; t <= turned + 300; t += 33) p.update(hidden(PINCHED, 90, 0.5), 'tracked', t, ASPECT);
    expect(p.state.finger).toBeNull();
  });

  for (const deg of [0, 45, 90, 135, 180]) {
    it(`${deg}°: a contact hidden in the picture but closed in 3D holds (hold rather than flip); a real opening releases`, () => {
      const p = new HandPinch(IMAGE_ONLY);
      let t = 0;
      for (; t <= 400; t += 33) p.update(rotated(PINCHED, deg, ASPECT), 'tracked', t, ASPECT);
      expect(p.state.finger).toBe('index');
      for (const end = t + 1500; t <= end; t += 33) p.update(hidden(PINCHED, deg, 0.5), 'tracked', t, ASPECT);
      expect(p.state.finger, 'hidden contact').toBe('index');
      for (const end = t + 400; t <= end; t += 33) p.update(rotated(OPEN_HAND, deg, ASPECT), 'tracked', t, ASPECT);
      expect(p.state.finger, 'opened').toBeNull();
    });
  }

  it('legacy rule: can be turned off (rotationHold.enabled)', () => {
    const p = new HandPinch({ cfg: { ...IMAGE_LEGACY.cfg, rotationHold: { ...GESTURES.pinch.rotationHold, enabled: false } } });
    let t = pinchThenTurn(p, 90);
    const turned = t;
    for (; t <= turned + 300; t += 33) p.update(hidden(PINCHED, 90, 0.5), 'tracked', t, ASPECT);
    expect(p.state.finger).toBeNull();
  });
});

describe('pinches in the recordings', () => {
  const run = (name: string) => {
    const rec = loadRecording(name);
    const hp = new HandPersistence({ imageSize: () => rec.source });
    const tracker = new PinchTracker();
    const fingers = new Set<string>();
    let pinchedFrames = 0;
    let pointingFrames = 0;
    let handFrames = 0;
    for (const f of rec.frames) {
      const view = hp.update(f.hands, f.t);
      for (const s of tracker.update(view.map((h) => ({ id: h.id, hand: h.hand, status: h.status })), f.t, rec.source.width / rec.source.height).values()) {
        handFrames++;
        if (s.pointing) pointingFrames++;
        if (s.finger) {
          fingers.add(s.finger);
          pinchedFrames++;
        }
      }
    }
    return Object.assign(fingers, { share: pinchedFrames / handFrames, pointing: pointingFrames / handFrames });
  };

  it('a still open hand never pinches (still.json)', () => {
    expect(run('still').size).toBe(0);
  });

  it('flicking with the index pointed is "play", not a pinch (flick.json, flick-fast.json)', () => {
    // These used to read as middle pinches (the thumb rests on the curled middle finger), which switched the instrument.
    for (const name of ['flick', 'flick-fast']) {
      const r = run(name);
      expect(r.size, name).toBe(0);
      expect(r.pointing, name).toBeGreaterThan(0.5);
    }
  });

  it('the index pinch in stretch.json is found', () => {
    expect(run('stretch').has('index')).toBe(true);
  });

  it('closing into a fist and opening again is (almost) never a pinch (fist-palm.json; the old detector: 28% of frames)', () => {
    expect(run('fist-palm').share).toBeLessThan(0.08);
  });

  it('the ring and pinky pinches in their recordings are found', () => {
    expect(run('pinch-ring').has('ring')).toBe(true);
    expect(run('pinch-pinky').has('pinky')).toBe(true);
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
