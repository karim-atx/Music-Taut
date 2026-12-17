import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseRecording } from '../../src/dev/recordingFormat';
import { DistanceHint, edgeLandmarkCount, handAreaShare, isTooClose } from '../../src/tracking/distanceHint';
import type { HandFrame } from '../../src/tracking/types';

const load = (name: string) =>
  parseRecording(JSON.parse(readFileSync(new URL(`../fixtures/recordings/${name}.json`, import.meta.url), 'utf8')));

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

/** The real hand moved so its fingertips stick out past the top edge. */
function cutOffAtTop(): HandFrame {
  const minY = Math.min(...realHand.landmarks.map((p) => p.y));
  return { ...realHand, landmarks: realHand.landmarks.map((p) => ({ ...p, y: p.y - minY - 0.05 })) };
}

describe('close-to-camera check', () => {
  it('does not flag the hands in any of the 12 recordings for being too big', () => {
    for (const name of ['pinch-index', 'pinch-middle', 'pinch-ring', 'pinch-pinky', 'pinch-index-middle', 'pinch-2fingers', 'pinch-3fingers', 'pinch-4fingers', 'stretch', 'flick', 'fist-palm', 'hand-leaves']) {
      for (const f of load(name).frames) for (const h of f.hands) expect(handAreaShare(h)).toBeLessThan(0.6);
    }
  });

  it('flags a hand that covers more than 60% of the frame', () => {
    expect(isTooClose(realHand)).toBe(false);
    const big = closer(10);
    expect(handAreaShare(big)).toBeGreaterThan(0.6);
    expect(isTooClose(big)).toBe(true);
  });

  it('flags a hand cut off at the frame edge', () => {
    const cut = cutOffAtTop();
    expect(edgeLandmarkCount(cut)).toBeGreaterThanOrEqual(4);
    expect(isTooClose(cut)).toBe(true);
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
