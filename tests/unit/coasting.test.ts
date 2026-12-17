import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countDropouts } from '../../src/dev/dropouts';
import { parseRecording } from '../../src/dev/recordingFormat';
import { HandPersistence, canStartGesture, holdsGesture } from '../../src/tracking/coasting';
import { coastWindowMs } from '../../src/tracking/config';
import type { HandFrame } from '../../src/tracking/types';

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

  it('keeps a lost hand for the window, moving along its velocity and fading from 1 to 0', () => {
    const hp = plain();
    // Moving right at 0.001 units per ms (0.033 per frame at 30 fps).
    hp.update([shifted(0)], 0);
    hp.update([shifted(0.033)], 33);
    const id = hp.update([shifted(0.066)], 66)[0]!.id;
    const window = hp.coastMs;
    expect(window).toBe(300);

    // Lost from here on: the fade starts at full opacity.
    const at100 = hp.update([], 100)[0]!;
    expect(at100).toMatchObject({ id, status: 'coasting' });
    expect(at100.opacity).toBeCloseTo(1, 5);
    // Predicted 34 ms further along: x + 0.034.
    expect(at100.hand.landmarks[0]!.x).toBeCloseTo(realHand.landmarks[0]!.x + 0.066 + 0.034, 5);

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
    hp.update([], 100);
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
