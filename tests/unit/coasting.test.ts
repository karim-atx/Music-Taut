import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countDropouts } from '../../src/dev/dropouts';
import { parseRecording } from '../../src/dev/recordingFormat';
import { GESTURES } from '../../src/gestures/config';
import { PinchTracker } from '../../src/gestures/pinch';
import { PluckDetector, type PluckHand } from '../../src/gestures/pluck';
import { HandPersistence, canStartGesture, decayedTravelMs, holdsGesture, handSizePx, matchRadius } from '../../src/tracking/coasting';
import { TRACKING, coastWindowMs } from '../../src/tracking/config';
import { palmLengthPx } from '../../src/tracking/frameCheck';
import { toSpace } from '../../src/tracking/space';
import { FINGERTIPS, LM, type HandFrame } from '../../src/tracking/types';
import { loadPinchTest } from '../helpers/pinchReport';
import { moved, placed, pointingHand } from '../helpers/synthetic';
import { useProfile } from '../helpers/profile';

// These tests are about Round 1.5 mechanisms that the tuned configuration leaves off (bad-frame rules, longer and
// motion-aware coasting, matching extras, the hidden-finger hold): they run with the Round 1.5 settings.
useProfile('current');

const load = (name: string) =>
  parseRecording(JSON.parse(readFileSync(new URL(`../fixtures/recordings/${name}.json`, import.meta.url), 'utf8')));

/** A real hand from the stretch recording. */
const realHand: HandFrame = load('stretch').frames.find((f) => f.hands.length === 2)!.hands[0]!;

/** The real hand shifted by (dx, dy) in normalised image units. */
function shifted(dx: number, dy = 0): HandFrame {
  return { ...realHand, landmarks: realHand.landmarks.map((p) => ({ x: p.x + dx, y: p.y + dy, z: p.z })) };
}

/** Geometry tests: no smoothing, so positions are exact. */
const plain = () => new HandPersistence({ smooth: false });

describe('coasting window', () => {
  it('is 5 processed frames or 300 ms, whichever is longer, capped at 450 ms', () => {
    expect(coastWindowMs(1000 / 30)).toBe(300); // 30 fps: 5 frames = 167 ms → 300 ms
    expect(coastWindowMs(1000 / 12)).toBeCloseTo(416.7, 1); // 12 fps (the Round 2 laptop): 5 frames
    expect(coastWindowMs(100)).toBe(450); // 10 fps: 5 frames = 500 ms → capped
    expect(coastWindowMs(250)).toBe(450); // 4 fps: capped
  });

  it('follows the measured time between processed frames', () => {
    const hp = plain();
    for (let i = 0; i < 30; i++) hp.update([shifted(0)], i * 33);
    expect(hp.coastMs).toBe(300);
    const slow = plain();
    for (let i = 0; i < 30; i++) slow.update([shifted(0)], i * 80);
    expect(slow.coastMs).toBeCloseTo(400, 0);
  });
});

describe('HandPersistence (coasting)', () => {
  it('shows a detected hand as tracked and fully opaque', () => {
    const [h] = plain().update([realHand], 0);
    expect(h).toMatchObject({ status: 'tracked', opacity: 1, sinceSeenMs: 0 });
    expect(canStartGesture(h!)).toBe(true);
  });

  it('keeps a lost hand for the window, moving along its (decaying) velocity and fading from 1 to 0', () => {
    const hp = plain();
    // Moving right at 0.001 units per ms (0.033 per frame at 30 fps). Seen in
    // only 3 frames, so it does not count as a fast hand (fastMinFrames): the normal window.
    hp.update([shifted(0)], 0);
    hp.update([shifted(0.033)], 33);
    const id = hp.update([shifted(0.066)], 66)[0]!.id;
    const window = hp.coastMs;
    expect(window).toBe(300);

    // Lost from here on: the fade starts at full opacity.
    const at100 = hp.update([], 100)[0]!;
    expect(at100).toMatchObject({ id, status: 'coasting' });
    expect(at100.opacity).toBeCloseTo(1, 5);
    // Predicted 34 ms further along, the velocity decaying: x + 0.001 × decayedTravel(34) (about 0.029).
    expect(at100.hand.landmarks[0]!.x).toBeCloseTo(realHand.landmarks[0]!.x + 0.066 + 0.001 * decayedTravelMs(34), 5);
    expect(decayedTravelMs(34)).toBeGreaterThan(28);

    // Half way through the rest of the window: half opacity.
    const mid = hp.view(100 + (66 + window - 100) / 2)[0]!;
    expect(mid.opacity).toBeCloseTo(0.5, 5);
    expect(mid.hand.landmarks[0]!.x).toBeGreaterThan(at100.hand.landmarks[0]!.x);
    expect(hp.view(66 + window)[0]!.opacity).toBeCloseTo(0, 5);

    // Gone after the window.
    expect(hp.view(66 + window + 1)).toEqual([]);
  });

  it('lasts 450 ms at 7.5 fps (5 frames of 133 ms, capped)', () => {
    const hp = plain();
    for (let i = 0; i < 30; i++) hp.update([shifted(0)], i * 133);
    const last = 29 * 133;
    hp.update([], last + 133);
    expect(hp.view(last + 440)).toHaveLength(1);
    expect(hp.view(last + 470)).toEqual([]);
  });

  it('treats a coasting hand as uncertain: no new gestures, but an existing pinch is held', () => {
    const hp = plain();
    hp.update([realHand], 0);
    const coasting = hp.update([], 100)[0];
    expect(canStartGesture(coasting!)).toBe(false);
    expect(holdsGesture(coasting)).toBe(true);
    // Really gone: the pinch may be released.
    expect(holdsGesture(hp.view(550)[0])).toBe(false);
  });

  it('picks the same hand back up when it is detected again within the window', () => {
    const hp = plain();
    const id = hp.update([realHand], 0)[0]!.id;
    hp.update([], 33);
    hp.update([], 66);
    const back = hp.update([shifted(0.02)], 100)[0]!;
    expect(back).toMatchObject({ id, status: 'tracked', opacity: 1 });
  });

  it('starts a new hand after the window has passed', () => {
    const hp = plain();
    const id = hp.update([realHand], 0)[0]!.id;
    // Results keep arriving (empty: MediaPipe found no hand). A gap with no result at all is a stall, which does
    // not count towards the window (see "stalls" below).
    for (let t = 33; t < 550; t += 33) hp.update([], t);
    const later = hp.update([realHand], 550)[0]!;
    expect(later.id).not.toBe(id);
  });

  it('reports hands that were just lost, once', () => {
    const hp = plain();
    hp.update([shifted(-0.2), shifted(0.2)], 0);
    expect(hp.justLost).toHaveLength(0);
    hp.update([shifted(0.2)], 33);
    expect(hp.justLost).toHaveLength(1);
    expect(hp.justLost[0]!.landmarks[0]!.x).toBeCloseTo(realHand.landmarks[0]!.x - 0.2, 9);
    hp.update([shifted(0.2)], 66);
    expect(hp.justLost).toHaveLength(0);
  });
});

describe('hand identity', () => {
  const idAt = (hands: ReturnType<HandPersistence['update']>, x: number) =>
    hands.find((h) => Math.abs(h.hand.landmarks[0]!.x - x) < 1e-9)!.id;

  it('keeps two hands apart by position even when detection order swaps', () => {
    const hp = plain();
    const left = shifted(-0.2);
    const right = shifted(0.2);
    const first = hp.update([left, right], 0);
    const swapped = hp.update([right, left], 33);
    expect(idAt(swapped, left.landmarks[0]!.x)).toBe(idAt(first, left.landmarks[0]!.x));
    expect(idAt(swapped, right.landmarks[0]!.x)).toBe(idAt(first, right.landmarks[0]!.x));
  });

  it('uses the best overall pairing, so two hands moving together keep their identities', () => {
    const hp = plain();
    // Hands at 0 and 0.2 both move right (by 0.15 and 0.12). The single closest
    // pair is the old right track with the new left hand (0.05 apart); taking
    // it first would leave the left track with nothing in reach (0.32 > 0.3)
    // and turn the right hand into a "new" hand.
    const a0 = shifted(0);
    const b0 = shifted(0.2);
    const first = hp.update([a0, b0], 0);
    const a1 = shifted(0.15);
    const b1 = shifted(0.32);
    const next = hp.update([a1, b1], 33);
    expect(next.filter((h) => h.status === 'tracked')).toHaveLength(2);
    expect(idAt(next, a1.landmarks[0]!.x)).toBe(idAt(first, a0.landmarks[0]!.x));
    expect(idAt(next, b1.landmarks[0]!.x)).toBe(idAt(first, b0.landmarks[0]!.x));
  });
});

describe('bad frames', () => {
  it('a rejected frame is not shown: the hand coasts on its last good landmarks, and the count goes up', () => {
    const hp = plain();
    for (let i = 0; i < 5; i++) hp.update([shifted(0)], i * 33);
    // All fingers stretched to twice their length (world coordinates).
    const broken: HandFrame = {
      ...realHand,
      worldLandmarks: realHand.worldLandmarks.map((p) => ({ x: p.x * 2, y: p.y * 2, z: p.z * 2 })),
    };
    const [h] = hp.update([broken], 5 * 33);
    expect(h!.status).toBe('coasting');
    expect(hp.rejectedFrames).toBe(1);
    expect(h!.hand.worldLandmarks).toEqual(realHand.worldLandmarks);
    // A good frame again: tracked.
    expect(hp.update([shifted(0)], 6 * 33)[0]!.status).toBe('tracked');
  });

  it('can be turned off', () => {
    const hp = new HandPersistence({ smooth: false, reject: false });
    for (let i = 0; i < 5; i++) hp.update([shifted(0)], i * 33);
    const broken: HandFrame = {
      ...realHand,
      worldLandmarks: realHand.worldLandmarks.map((p) => ({ x: p.x * 2, y: p.y * 2, z: p.z * 2 })),
    };
    expect(hp.update([broken], 5 * 33)[0]!.status).toBe('tracked');
    expect(hp.rejectedFrames).toBe(0);
  });
});

describe('smoothing in the pipeline', () => {
  it('smooths a hand that wobbles in place', () => {
    const wobble = (i: number) => shifted(i % 2 ? 0.004 : -0.004);
    const raw = new HandPersistence({ smooth: false });
    const smooth = new HandPersistence();
    let rawSpread = 0;
    let smoothSpread = 0;
    let prevRaw = 0;
    let prevSmooth = 0;
    for (let i = 0; i < 40; i++) {
      const r = raw.update([wobble(i)], i * 33)[0]!.hand.landmarks[8]!.x;
      const s = smooth.update([wobble(i)], i * 33)[0]!.hand.landmarks[8]!.x;
      if (i > 10) {
        rawSpread += Math.abs(r - prevRaw);
        smoothSpread += Math.abs(s - prevSmooth);
      }
      prevRaw = r;
      prevSmooth = s;
    }
    expect(smoothSpread).toBeLessThan(rawSpread * 0.3);
  });
});

describe('the recordings', () => {
  // Recorded on a laptop at ~7.5 fps. In these takes MediaPipe never dropped a
  // hand for a frame or two (it did in the earlier flick and stretch takes),
  // so the counts are 0 both ways; rejection and coasting must not add any.
  it.each([
    ['flick', 0, 0, 0],
    ['stretch', 0, 0, 1],
    ['close-up', 0, 0, 2],
  ])('%s: %i dropped frames raw, %i with rejection and coasting, %i rejected', (name, before, after, rejected) => {
    const frames = load(name).frames;
    expect(countDropouts(frames, { coast: false, reject: false }).droppedFrames).toBe(before);
    const app = countDropouts(frames, { coast: true, reject: true });
    expect(app.droppedFrames).toBe(after);
    expect(app.rejectedFrames).toBe(rejected);
  });

  it('rejection and coasting never add dropped frames, and reject under 10% of hand frames, in any recording', () => {
    for (const name of [
      'pinch-index', 'pinch-middle', 'pinch-ring', 'pinch-pinky', 'pinch-index-middle',
      'pinch-2fingers', 'pinch-3fingers', 'pinch-4fingers', 'fist-palm', 'hand-leaves',
    ]) {
      const frames = load(name).frames;
      const raw = countDropouts(frames, { coast: false, reject: false });
      const app = countDropouts(frames, { coast: true, reject: true });
      expect(app.droppedFrames, name).toBeLessThanOrEqual(raw.droppedFrames);
      const handFrames = frames.reduce((n, f) => n + f.hands.length, 0);
      expect(app.rejectedFrames, name).toBeLessThan(handFrames * 0.1);
    }
  });
});

describe('fast moves (motion-aware coasting)', () => {
  const SIZE = { width: 1280, height: 720 };
  /** One hand size of the test hand, in normalised x units. */
  const HAND_X = handSizePx(realHand, SIZE.width, SIZE.height) / SIZE.width;
  const fastHp = () => new HandPersistence({ smooth: false, imageSize: () => SIZE });

  /**
   * Feeds `n` frames `dt` ms apart of the test hand moving right at
   * `sizesPerSec` (hand sizes per second), from x offset `x0` (normalised). Returns the last time and offset.
   */
  function moving(hp: HandPersistence, sizesPerSec: number, n = 8, dt = 80, x0 = 0, t0 = 0, dy = 0) {
    let t = t0;
    let x = x0;
    for (let i = 0; i < n; i++) {
      t = t0 + i * dt;
      x = x0 + (sizesPerSec * HAND_X * (t - t0)) / 1000;
      hp.update([shifted(x, dy)], t);
    }
    return { t, x, id: hp.view(t)[0]!.id };
  }

  it('measures speed in hand sizes per second, the same near and far', () => {
    const near = fastHp();
    moving(near, 2);
    const far = fastHp();
    // Half-size hand moving half as far per second: the same 2 hand sizes per second.
    const small = (dx: number) => placed(realHand, realHand.landmarks[0]!.x + dx, realHand.landmarks[0]!.y, 0.5);
    const smallX = handSizePx(small(0), SIZE.width, SIZE.height) / SIZE.width;
    for (let i = 0; i < 8; i++) far.update([small((2 * smallX * i * 80) / 1000)], i * 80);
    expect(near.view(560)[0]!.speed).toBeCloseTo(2, 1);
    expect(far.view(560)[0]!.speed).toBeCloseTo(2, 1);
  });

  it(`coasts a hand lost while moving fast for ${TRACKING.coasting.fastMs} ms, a slow one for the normal window`, () => {
    expect(TRACKING.coasting.fastMs).toBe(650);
    const fast = fastHp();
    const f = moving(fast, 2);
    fast.update([], f.t + 80);
    expect(fast.coastMs).toBeLessThan(400); // 5 frames of 80 ms, once the frame time has settled
    expect(fast.fastCoastMs).toBe(650);
    expect(fast.view(f.t + 640)).toHaveLength(1);
    expect(fast.view(f.t + 640)[0]!.status).toBe('coasting');
    expect(fast.view(f.t + 660)).toEqual([]);

    const slow = fastHp();
    const s = moving(slow, 0.25);
    slow.update([], s.t + 80);
    expect(slow.view(s.t + slow.coastMs - 5)).toHaveLength(1);
    expect(slow.view(s.t + slow.coastMs + 5)).toEqual([]);
  });

  it('a fast lost hand slows to a stop along its path instead of flying off, and fades out', () => {
    const hp = fastHp();
    const f = moving(hp, 3);
    hp.update([], f.t + 80);
    const x = (ms: number) => hp.view(f.t + ms)[0]!.hand.landmarks[0]!.x - realHand.landmarks[0]!.x - f.x;
    const v = (3 * HAND_X) / 1000; // normalised units per ms
    // Moving on at first…
    expect(x(80)).toBeGreaterThan(0.5 * v * 80);
    // …but never further than speed × decayMs, and almost still by the end.
    expect(x(640)).toBeLessThanOrEqual(v * TRACKING.coasting.decayMs + 1e-9);
    expect(x(640) - x(400)).toBeLessThan(0.02 * HAND_X);
    expect(hp.view(f.t + 300)[0]!.opacity).toBeGreaterThan(hp.view(f.t + 600)[0]!.opacity);
    expect(hp.view(f.t + 649)[0]!.opacity).toBeLessThan(0.02);
  });

  it('a fast hand found again near its prediction within the long window is the same hand', () => {
    const hp = fastHp();
    const f = moving(hp, 2);
    hp.update([], f.t + 80);
    hp.update([], f.t + 300);
    // 550 ms after it was last seen (past the normal 400 ms window), half a palm from the prediction.
    const predicted = hp.view(f.t + 550)[0]!.hand.landmarks[0]!.x - realHand.landmarks[0]!.x;
    const back = hp.update([shifted(predicted + 0.25 * HAND_X)], f.t + 550)[0]!;
    expect(back).toMatchObject({ id: f.id, status: 'tracked', opacity: 1 });
    expect(hp.recoveredFast).toBe(1);
    expect(hp.lostFast).toBe(0);
  });

  it('counts a fast hand that is not found again in lostFast, once; a slow one or a phantom is not counted', () => {
    const hp = fastHp();
    const f = moving(hp, 2);
    for (let t = f.t + 80; t <= f.t + 1200; t += 80) hp.update([], t);
    expect(hp.lostFast).toBe(1);
    expect(hp.recoveredFast).toBe(0);
    // Found again far too late: a new hand, and the count stays.
    expect(hp.update([shifted(f.x)], f.t + 1280)[0]!.id).not.toBe(f.id);
    expect(hp.lostFast).toBe(1);

    const slow = fastHp();
    const s = moving(slow, 0.25);
    for (let t = s.t + 80; t <= s.t + 1200; t += 80) slow.update([], t);
    expect(slow.lostFast).toBe(0);

    // A detection that lasts 2 frames (a phantom), however fast, is not a fast hand.
    const phantom = fastHp();
    const p = moving(phantom, 4, 2);
    for (let t = p.t + 80; t <= p.t + 1200; t += 80) phantom.update([], t);
    expect(phantom.lostFast).toBe(0);
  });

  it('a hand reappearing beyond the match radius is a new hand', () => {
    const hp = fastHp();
    const f = moving(hp, 2);
    hp.update([], f.t + 80);
    const predicted = hp.view(f.t + 300)[0]!.hand.landmarks[0]!.x - realHand.landmarks[0]!.x;
    // Radius after 300 ms at 2 hand sizes per second: 1.5 + 0.5 × 2 × 0.3 = 1.8 hand sizes.
    expect(matchRadius(2, 300)).toBeCloseTo(1.8, 5);
    const hands = hp.update([shifted(predicted - 2.25 * HAND_X)], f.t + 300);
    expect(hands.find((h) => h.status === 'tracked')!.id).not.toBe(f.id);
    expect(hands.find((h) => h.id === f.id)!.status).toBe('coasting');
  });

  it('the match radius is in hand sizes: it grows with speed × time lost, up to a cap', () => {
    expect(matchRadius(0, 0)).toBe(TRACKING.matching.sizes);
    expect(matchRadius(2, 500)).toBeGreaterThan(matchRadius(2, 200));
    expect(matchRadius(4, 300)).toBeGreaterThan(matchRadius(2, 300));
    expect(matchRadius(50, 650)).toBe(TRACKING.matching.maxSizes);
    // Same image distance: within reach of a near (big) hand, out of reach of a far (small) one.
    const run = (scale: number, gapSizes: number) => {
      const hp = fastHp();
      const at = (dx: number) => placed(realHand, 0.4 + dx, 0.5, scale);
      const sizeX = handSizePx(at(0), SIZE.width, SIZE.height) / SIZE.width;
      let id = 0;
      for (let i = 0; i < 6; i++) id = hp.update([at(0)], i * 80)[0]!.id;
      hp.update([], 480);
      return { same: hp.update([at(gapSizes * sizeX)], 560).find((h) => h.status === 'tracked')!.id === id };
    };
    expect(run(1, 1.25).same).toBe(true);
    expect(run(1, 1.75).same).toBe(false);
    expect(run(0.4, 1.25).same).toBe(true);
    expect(run(0.4, 1.75).same).toBe(false);
  });

  it('two hands cannot swap: a hand lost while moving fast towards the other keeps its identity', () => {
    const hp = fastHp();
    const still = shifted(0.35);
    let t = 0;
    let idA = 0;
    let idB = 0;
    // A moves right towards B at 2 hand sizes per second; B stays put.
    for (let i = 0; i < 8; i++, t += 80) {
      const hands = hp.update([shifted((2 * HAND_X * t) / 1000), still], t);
      idA = hands.find((h) => h.hand.landmarks[0]!.x < still.landmarks[0]!.x - 1e-6)!.id;
      idB = hands.find((h) => Math.abs(h.hand.landmarks[0]!.x - still.landmarks[0]!.x) < 1e-9)!.id;
    }
    const lastA = (2 * HAND_X * (t - 80)) / 1000;
    // A is lost; only B is found for 400 ms. B keeps its id, A coasts.
    for (let i = 0; i < 5; i++, t += 80) {
      const hands = hp.update([still], t);
      expect(hands.find((h) => h.status === 'tracked')!.id).toBe(idB);
      expect(hands.find((h) => h.id === idA)?.status).toBe('coasting');
    }
    // A is found again near its prediction, listed first or second: both keep their ids.
    const predicted = hp.view(t)!.find((h) => h.id === idA)!.hand.landmarks[0]!.x - realHand.landmarks[0]!.x;
    expect(predicted).toBeGreaterThan(lastA);
    const back = hp.update([still, shifted(predicted + 0.1 * HAND_X)], t);
    expect(back.find((h) => h.id === idA)!.status).toBe('tracked');
    expect(back.find((h) => h.id === idB)!.hand.landmarks[0]!.x).toBeCloseTo(still.landmarks[0]!.x, 9);
  });

  it('a fast hand lost at the edge of the image left the view: not counted in lostFast', () => {
    const hp = fastHp();
    // Moving right until its rightmost point is at the right edge (palm centre within half a hand size of it).
    const edgeX = 1 - realHand.landmarks.reduce((m, p) => Math.max(m, p.x), 0);
    const f = moving(hp, 2, 8, 80, edgeX - (2 * HAND_X * 560) / 1000);
    for (let t = f.t + 80; t <= f.t + 1200; t += 80) hp.update([], t);
    expect(hp.lostFast).toBe(0);
  });

  it('a fast hand keeps plucking along its predicted (slowing) path while it coasts', () => {
    const hp = fastHp();
    const f = moving(hp, 3);
    const plucker = new PluckDetector();
    const toPluck = (h: ReturnType<HandPersistence['view']>[number]): PluckHand => ({
      id: h.id,
      points: [...FINGERTIPS.map((i) => toSpace(h.hand.landmarks[i]!, SIZE)), toSpace(h.hand.landmarks[LM.WRIST]!, SIZE)],
      palm: palmLengthPx(h.hand, SIZE.width, SIZE.height) / Math.min(SIZE.width, SIZE.height),
      blocked: false,
      predicted: h.status !== 'tracked',
    });
    // A vertical string a third of a palm length ahead of the index fingertip, where tracking is lost.
    const tip = toSpace(shifted(f.x).landmarks[LM.INDEX_TIP]!, SIZE);
    const palm = palmLengthPx(realHand, SIZE.width, SIZE.height) / Math.min(SIZE.width, SIZE.height);
    const string = { id: 1, a: { x: tip.x + palm / 3, y: tip.y - 1 }, b: { x: tip.x + palm / 3, y: tip.y + 1 }, pluckable: true };
    plucker.update(hp.view(f.t).map(toPluck), [string], f.t);
    hp.update([], f.t + 80);
    const plucks = [];
    // Screen refreshes every 16 ms while the hand coasts.
    for (let t = f.t + 16; t <= f.t + 600; t += 16) plucks.push(...plucker.update(hp.view(t).map(toPluck), [string], t));
    expect(plucks).toHaveLength(1);
    expect(plucks[0]).toMatchObject({ handId: f.id, stringId: 1 });
    expect(plucks[0]!.t).toBeGreaterThan(f.t); // after the hand was last seen
  });

  it('view() changes nothing: only update() removes a hand', () => {
    const hp = fastHp();
    const f = moving(hp, 2);
    hp.update([], f.t + 80);
    expect(hp.view(f.t + 5000)).toEqual([]);
    expect(hp.update([shifted(f.x)], f.t + 160)[0]!.id).toBe(f.id);
  });

  it('starts over when time goes backwards (a replay restarted)', () => {
    const hp = fastHp();
    const f = moving(hp, 2);
    hp.update([], f.t + 80);
    const again = hp.update([shifted(0)], 0);
    expect(again).toHaveLength(1);
    expect(again[0]!.id).not.toBe(f.id);
  });

  it('a pointing hand that coasts after a fast flick stays pointing, and keeps pointing when found again', () => {
    const size = { width: 640, height: 480 };
    const hp = new HandPersistence({ imageSize: () => size });
    const pinch = new PinchTracker({ cfg: { ...GESTURES.pinch, detector: 'score' } });
    const point = pointingHand();
    const sizeX = handSizePx(point, size.width, size.height) / size.width;
    const at = (t: number) => moved(point, (1.5 * sizeX * t) / 1000);
    let t = 0;
    let id = 0;
    for (; t <= 640; t += 80) {
      const hands = hp.update([at(t)], t);
      id = hands[0]!.id;
      pinch.update(hands, t, 4 / 3);
    }
    expect(pinch.get(id)!.state.pointing).toBe(true);
    // Lost for 500 ms (longer than the normal 400 ms window): coasting, same id, still pointing.
    for (; t <= 1120; t += 80) {
      const hands = hp.update([], t);
      expect(hands).toHaveLength(1);
      expect(hands[0]).toMatchObject({ id, status: 'coasting' });
      expect(pinch.update(hands, t, 4 / 3).get(id)!.pointing).toBe(true);
    }
    const predicted = hp.view(t)[0]!.hand.landmarks[0]!.x;
    const back = hp.update([moved(point, predicted - point.landmarks[0]!.x)], t);
    expect(back[0]).toMatchObject({ id, status: 'tracked' });
    expect(pinch.update(back, t, 4 / 3).get(id)!.pointing).toBe(true);
  });
});

describe('fast moves in the pinch-test recordings (Round 2, 12–14 fps)', () => {
  // Before motion-aware coasting the swipe step lost the hand 3 (laptop) and
  // 2 (phone) times, with 9 and 16 frames rejected as bad; "move back" on the
  // phone had 12 rejected. The one phone loss left is a phantom second hand.
  it.each([
    ['laptop', 0, 5, 1],
    ['phone', 1, 8, 2],
  ] as const)('%s: swipe step loses at most %i hands and rejects at most %i frames; move back rejects at most %i', (device, maxLost, maxRejected, maxMoveRejected) => {
    const rec = loadPinchTest(device);
    const hp = new HandPersistence({ imageSize: () => rec.source });
    let prev = new Set<number>();
    let rejected = 0;
    let lost = 0;
    let lostFast = 0;
    let moveRejected = 0;
    for (const f of rec.frames) {
      const r0 = hp.rejectedFrames;
      const lf0 = hp.lostFast;
      const ids = new Set(hp.update(f.hands, f.t).map((h) => h.id));
      if (f.label?.kind === 'swipe') {
        for (const id of prev) if (!ids.has(id)) lost++;
        rejected += hp.rejectedFrames - r0;
        lostFast += hp.lostFast - lf0;
      }
      if (f.label?.kind === 'move' && f.label.orientation === 'back') moveRejected += hp.rejectedFrames - r0;
      prev = ids;
    }
    expect(lost).toBeLessThanOrEqual(maxLost);
    expect(lostFast).toBe(0);
    expect(rejected).toBeLessThanOrEqual(maxRejected);
    expect(moveRejected).toBeLessThanOrEqual(maxMoveRejected);
  });
});
