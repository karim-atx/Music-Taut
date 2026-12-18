/**
 * A pinch never starts on image overlap alone (Round 2b, GESTURES.pinch.depth):
 * the thumb must also be near the finger in MediaPipe's 3D hand landmarks.
 * Side-on with the pinky towards the camera, the fingers overlap in the
 * picture and the app made an Oud without the pinky touching the thumb.
 */
import { describe, expect, it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import { PinchTracker, depthGap } from '../../src/gestures/pinch';
import type { Finger } from '../../src/model/instruments';
import type { HandFrame } from '../../src/tracking/types';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { activeHand, replay } from '../helpers/pinchEval';
import { loadFixture } from '../helpers/fixtures';
import { OPEN_HAND, pinching, placed } from '../helpers/synthetic';
import { useProfile } from '../helpers/profile';

useProfile('new');

/** Fingers held for 1 s; the fingers pinched, ever. */
function hold(hand: HandFrame): Set<string> {
  const t = new PinchTracker();
  const seen = new Set<string>();
  for (let ms = 0; ms <= 1000; ms += 33) for (const s of t.update([{ id: 1, hand, status: 'tracked' }], ms, 4 / 3).values()) if (s.finger) seen.add(s.finger);
  return seen;
}

describe('3D check', () => {
  it.each(['index', 'pinky'] as Finger[])('%s: touching in the picture and in 3D is a pinch; touching only in the picture is not', (f) => {
    const real = placed(pinching(OPEN_HAND, f), 0.5, 0.7);
    expect(depthGap(real, f)).toBeLessThan(GESTURES.pinch.depth.max[f]);
    expect(hold(real)).toEqual(new Set([f]));
    // The image says touching, the 3D landmarks say the hand is open.
    const overlap: HandFrame = { ...real, worldLandmarks: OPEN_HAND.worldLandmarks.map((p) => ({ ...p })) };
    expect(depthGap(overlap, f)).toBeGreaterThan(GESTURES.pinch.depth.sideMax[f]);
    expect(hold(overlap)).toEqual(new Set());
  });

  it('without the check the same overlap is read as a pinch (what the check prevents)', () => {
    const overlap: HandFrame = { ...placed(pinching(OPEN_HAND, 'pinky'), 0.5, 0.7), worldLandmarks: OPEN_HAND.worldLandmarks.map((p) => ({ ...p })) };
    GESTURES.pinch.depth.enabled = false;
    try {
      expect(hold(overlap).size).toBeGreaterThan(0);
    } finally {
      GESTURES.pinch.depth.enabled = true;
    }
  });
});

describe('the recordings: no pinch starts while the hand is open and side-on', () => {
  it.each(['pinch-test/laptop', 'pinch-test/phone', 'pinch-test/laptop-2', 'pinch-test/phone-2', 'angles/laptop', 'angles/phone'])('%s', (name) => {
    applyProfile(PROFILES.new);
    const rec = loadFixture(name);
    const res = replay(rec, new PinchTracker());
    const serial = new Map<number, number>();
    const falses: string[] = [];
    for (const f of res) {
      const act = activeHand(f.hands);
      const l = f.label;
      for (const [id, s] of f.states) {
        const before = serial.get(id) ?? 0;
        serial.set(id, s.serial);
        if (s.serial <= before || !s.finger || id !== act?.id || !l) continue;
        const angle = (l as { angle?: string }).angle;
        const openSide = (l.kind === 'open' && l.orientation === 'side') || (l.kind === 'angle' && !l.finger && (angle === 'thumb-side' || angle === 'pinky-side'));
        // Holding an index pinch side-on with the pinky towards the camera must not turn into a pinky pinch.
        const wrongSide = l.kind === 'angle' && l.finger && l.finger !== s.finger;
        if (openSide || wrongSide) falses.push(`${(f.t / 1000).toFixed(1)} s ${l.kind} ${angle ?? l.orientation}: ${s.finger}`);
      }
    }
    expect(falses).toEqual([]);
  });
});
