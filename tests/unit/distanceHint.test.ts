import { describe, expect, it } from 'vitest';
import { HandPersistence } from '../../src/tracking/coasting';
import { DistanceHint, edgeLandmarkCount, handAreaShare, isTooClose, sideShare } from '../../src/tracking/distanceHint';
import type { HandFrame } from '../../src/tracking/types';
import { loadFixture } from '../helpers/fixtures';

const load = (name: string) =>
  loadFixture(`recordings/${name}`);

const realHand: HandFrame = load('stretch').frames.find((f) => f.hands.length === 2)!.hands[0]!;

/** The real hand scaled about its centre, as if held `factor` times closer to the camera, then centred in the frame. */
function closer(factor: number): HandFrame {
  const cx = realHand.landmarks.reduce((a, p) => a + p.x, 0) / 21;
  const cy = realHand.landmarks.reduce((a, p) => a + p.y, 0) / 21;
  return {
    ...realHand,
    landmarks: realHand.landmarks.map((p) => ({ x: 0.5 + (p.x - cx) * factor, y: 0.5 + (p.y - cy) * factor, z: p.z })),
  };
}

/** A hand moved so its fingertips stick out past the top edge (`by`: how far past). */
function cutOffAtTop(h: HandFrame = realHand, by = 0.05): HandFrame {
  const minY = Math.min(...h.landmarks.map((p) => p.y));
  return { ...h, landmarks: h.landmarks.map((p) => ({ ...p, y: p.y - minY - by })) };
}

describe('close-to-camera check', () => {
  it('does not flag the hands in any of the 13 recordings for being too big', () => {
    for (const name of ['pinch-index', 'pinch-middle', 'pinch-ring', 'pinch-pinky', 'pinch-index-middle', 'pinch-2fingers', 'pinch-3fingers', 'pinch-4fingers', 'stretch', 'flick', 'fist-palm', 'hand-leaves', 'close-up']) {
      for (const f of load(name).frames) for (const h of f.hands) expect(handAreaShare(h)).toBeLessThan(0.6);
    }
  });

  it('flags a hand that covers more than 60% of the frame', () => {
    expect(isTooClose(realHand)).toBe(false);
    const big = closer(10);
    expect(handAreaShare(big)).toBeGreaterThan(0.6);
    expect(isTooClose(big)).toBe(true);
  });

  it('flags a big hand cut off at the frame edge, but not a normal-size one (leaving the frame or resting at the edge)', () => {
    const small = cutOffAtTop();
    expect(edgeLandmarkCount(small)).toBeGreaterThanOrEqual(4);
    expect(sideShare(small, 16 / 9)).toBeLessThan(0.35);
    expect(isTooClose(small)).toBe(false);
    const big = cutOffAtTop(closer(2.5));
    expect(sideShare(big, 16 / 9)).toBeGreaterThan(0.35);
    expect(isTooClose(big)).toBe(true);
  });

  it('QA round 2: a normal-size hand resting at the bottom of a phone image does not show "move back" (pinch-test/phone-2 under 2% of the time)', () => {
    const rec = loadFixture('pinch-test/phone-2');
    const aspect = rec.source.width / rec.source.height;
    const hint = new DistanceHint();
    let shownMs = 0;
    for (let i = 0; i < rec.frames.length; i++) {
      const f = rec.frames[i]!;
      const dt = Math.min(200, (rec.frames[i + 1]?.t ?? f.t) - f.t);
      if (hint.update(f.hands, f.t, [], aspect)) shownMs += dt;
    }
    expect(shownMs / rec.frames.at(-1)!.t).toBeLessThan(0.02);
  });

  it('shows the hint while the hand leaves the frame in hand-leaves.json, and never in the pinch recordings', () => {
    const run = (name: string) => {
      const hint = new DistanceHint();
      return load(name).frames.some((f) => hint.update(f.hands, f.t));
    };
    expect(run('hand-leaves')).toBe(true);
    for (const name of ['pinch-index', 'pinch-middle', 'pinch-ring', 'pinch-pinky', 'stretch', 'flick']) expect(run(name)).toBe(false);
  });
});

describe('DistanceHint timing', () => {
  it('waits 250 ms before showing and 1 s before hiding, so it does not flicker', () => {
    const hint = new DistanceHint();
    const big = [closer(10)];
    expect(hint.update(big, 0)).toBe(false);
    expect(hint.update(big, 200)).toBe(false);
    expect(hint.update(big, 260)).toBe(true);
    // Hand moves back: hint stays a moment, then goes.
    expect(hint.update([realHand], 300)).toBe(true);
    expect(hint.update([realHand], 1200)).toBe(true);
    expect(hint.update([realHand], 1310)).toBe(false);
  });

  it('a brief close moment does not show it', () => {
    const hint = new DistanceHint();
    hint.update([closer(10)], 0);
    expect(hint.update([realHand], 100)).toBe(false);
    expect(hint.update([closer(10)], 200)).toBe(false);
  });
});

/** The real hand scaled up about the centre of its bounding box and centred, so it stays clear of the edges. */
function large(factor = 3.3): HandFrame {
  const xs = realHand.landmarks.map((p) => p.x);
  const ys = realHand.landmarks.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return {
    ...realHand,
    landmarks: realHand.landmarks.map((p) => ({ x: 0.5 + (p.x - cx) * factor, y: 0.5 + (p.y - cy) * factor, z: p.z })),
  };
}

describe('hint when a hand is lost while close', () => {
  /** Runs a recording through the app's pipeline: coasting tells the hint which hands were just lost. */
  const firstHintFrame = (name: string) => {
    const hp = new HandPersistence();
    const hint = new DistanceHint();
    return load(name).frames.findIndex((f) => {
      hp.update(f.hands, f.t);
      return hint.update(f.hands, f.t, hp.justLost);
    });
  };

  it('shows the hint at once when a large hand (over 35% of the frame) is lost', () => {
    const hint = new DistanceHint();
    const big = large();
    expect(handAreaShare(big)).toBeGreaterThan(0.35);
    expect(handAreaShare(big)).toBeLessThan(0.6);
    expect(edgeLandmarkCount(big)).toBe(0);
    expect(hint.update([big], 0)).toBe(false);
    expect(hint.update([], 133, [big])).toBe(true);
    // And hides again a second after.
    expect(hint.update([], 1000)).toBe(true);
    expect(hint.update([], 1200)).toBe(false);
  });

  it('shows the hint at once when a big hand touching the edge is lost; a normal-size one leaving at the edge does not', () => {
    // Just the tips of two fingers at the top edge: not enough for the existing rule.
    const touching = (h: HandFrame) => cutOffAtTop(h, -0.001);
    expect(edgeLandmarkCount(touching(realHand))).toBeGreaterThanOrEqual(2);
    expect(new DistanceHint().update([], 0, [touching(realHand)])).toBe(false);
    const big = touching(closer(2.5));
    expect(edgeLandmarkCount(big)).toBeGreaterThanOrEqual(2);
    expect(new DistanceHint().update([], 0, [big])).toBe(true);
  });

  it('does not show it when a small hand away from the edges is lost', () => {
    const hint = new DistanceHint();
    expect(hint.update([], 0, [realHand])).toBe(false);
  });

  it('shows it while a hand is both large (over 40% of the short side) and at the edge', () => {
    // 45% of the image's short side: not too close on its own (the limit is 50%), too close at the edge.
    const big = large(0.45 / sideShare(realHand, 16 / 9));
    expect(sideShare(big, 16 / 9)).toBeCloseTo(0.45, 2);
    const minY = Math.min(...big.landmarks.map((p) => p.y));
    const atTop: HandFrame = { ...big, landmarks: big.landmarks.map((p) => ({ ...p, y: p.y - minY + 0.001 })) };
    expect(isTooClose(atTop)).toBe(true);
    expect(isTooClose(big)).toBe(false);
  });

  it('triggers in close-up.json as the hand reaches the camera, and in hand-leaves.json', () => {
    // close-up: the hand's longer side passes 50% of the image's short side at frame 48 (Round 3, QA-1 F5; with the
    // area rule it showed only from frame 76, when the hand touched the edge at 87%).
    const first = firstHintFrame('close-up');
    expect(first).toBeGreaterThanOrEqual(46);
    expect(first).toBeLessThan(60);
    expect(firstHintFrame('hand-leaves')).toBeGreaterThan(0);
  });

  it('never triggers in the pinch, stretch, flick or fist recordings', () => {
    for (const name of ['pinch-index', 'pinch-middle', 'pinch-ring', 'pinch-pinky', 'pinch-index-middle', 'pinch-2fingers', 'pinch-3fingers', 'pinch-4fingers', 'stretch', 'flick', 'fist-palm']) {
      expect(firstHintFrame(name), name).toBe(-1);
    }
  });
});
