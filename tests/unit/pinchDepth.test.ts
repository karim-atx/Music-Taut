/**
 * A pinch never starts on image overlap alone (Round 2b, GESTURES.pinch.depth):
 * the thumb must also be near the finger in MediaPipe's 3D hand landmarks.
 * Side-on with the pinky towards the camera, the fingers overlap in the
 * picture and the app made an Oud without the pinky touching the thumb.
 */
import { describe, expect, it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import { HandPinch, PinchTracker, depthGap } from '../../src/gestures/pinch';
import type { Finger } from '../../src/model/instruments';
import type { HandFrame } from '../../src/tracking/types';
import { activeHand, replay } from '../helpers/pinchEval';
import { loadFixture } from '../helpers/fixtures';
import { PICTURE_ONLY } from '../helpers/simplePinch';
import { OPEN_HAND, pinching, placed } from '../helpers/synthetic';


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

});

describe('side-on, a pinch whose 3D gap reads too wide', () => {
  // Ring, side-on: the thumb touches the fingertip in the picture, and the 3D landmarks put them a palm apart.
  const base = pinching(OPEN_HAND, 'ring');
  const deep: HandFrame = { ...base, worldLandmarks: base.worldLandmarks.map((p, i) => (i === 4 ? { ...p, z: p.z + 0.12 } : p)) };
  it('is believed only once the score has stayed sure for a while, and only side-on', () => {
    const { sideSureMs } = GESTURES.pinch.depth;
    // `facingPalm` 2: this hand is read as side-on whatever way it faces.
    const started = (facingPalm: number) => {
      const p = new HandPinch({ ...PICTURE_ONLY, cfg: { ...GESTURES.pinch, facingPalm } });
      for (let t = 0; t < 3000; t += 50) if (p.update(deep, 'tracked', t).finger) return t;
      return null;
    };
    expect(depthGap(deep, 'ring')).toBeGreaterThan(GESTURES.pinch.depth.sideMax.ring);
    // Seen palm-on: never. Side-on: late.
    expect(started(GESTURES.pinch.facingPalm)).toBeNull();
    const at = started(2);
    expect(at).toBeGreaterThanOrEqual(sideSureMs);
    expect(at).toBeLessThan(sideSureMs + 200);
  });
});

describe('the recordings: no pinch starts while the hand is open and side-on', () => {
  it.each(['pinch-test/laptop', 'pinch-test/phone', 'pinch-test/laptop-2', 'pinch-test/phone-2', 'angles/laptop', 'angles/phone'])('%s', (name) => {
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
        // The player was a moment early: the finger the very next step asks for (phone-2, 88 s: its gap is closed).
        const early = res.some((g) => g.t > f.t && g.t <= f.t + 300 && g.label?.kind === 'pinch' && g.label.finger === s.finger);
        if ((openSide && !early) || wrongSide) falses.push(`${(f.t / 1000).toFixed(1)} s ${l.kind} ${angle ?? l.orientation}: ${s.finger}`);
      }
    }
    expect(falses).toEqual([]);
  });
});
