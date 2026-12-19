/**
 * Orientation correction over time (Round 3, QA-1 F4; handPose.ts, pinch.ts
 * sameLabelFix): the left/right label lock, no palm↔back jump without
 * passing side-on, and two hands of one player never both "Left".
 */
import { describe, expect, it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import { HandPoseTracker } from '../../src/gestures/handPose';
import { sameLabelFix } from '../../src/gestures/pinch';
import type { HandFrame } from '../../src/tracking/types';
import { OPEN_HAND, otherHand, placed, rotated } from '../helpers/synthetic';

const ASPECT = 4 / 3;
const O = GESTURES.pinch.orientation;
const labelled = (h: HandFrame, label: 'Left' | 'Right', score = 0.97): HandFrame => ({ ...h, handedness: { label, score } });
/** The open hand's own label, confidently. */
const own = OPEN_HAND.handedness.label as 'Left' | 'Right';
const wrong: 'Left' | 'Right' = own === 'Left' ? 'Right' : 'Left';

describe('left/right label lock', () => {
  it('after a few confident labels, a run of wrong labels shorter than unlockMs does not flip palm to back', () => {
    const p = new HandPoseTracker();
    const palm = rotated(OPEN_HAND, 0, ASPECT);
    let t = 0;
    for (; t < 300; t += 33) expect(p.update(labelled(palm, own), ASPECT, t).orientation).toBe('palm');
    // MediaPipe now calls it the other hand, confidently, for most of a second: the palm stays a palm.
    for (const end = t + O.unlockMs - 100; t < end; t += 33) expect(p.update(labelled(palm, wrong), ASPECT, t).orientation, `${t} ms`).toBe('palm');
  });

  it('without the lock (no frame times), the same wrong labels flip it within a few frames: what the lock prevents', () => {
    const p = new HandPoseTracker();
    const palm = rotated(OPEN_HAND, 0, ASPECT);
    for (let i = 0; i < 10; i++) p.update(labelled(palm, own), ASPECT);
    let s = p.state;
    for (let i = 0; i < 20; i++) s = p.update(labelled(palm, wrong), ASPECT);
    expect(s.orientation).toBe('back');
  });

  it('a lasting change of label (a different hand took the id) is followed after unlockMs', () => {
    const p = new HandPoseTracker();
    const palm = rotated(OPEN_HAND, 0, ASPECT);
    let t = 0;
    for (; t < 300; t += 33) p.update(labelled(palm, own), ASPECT, t);
    const before = p.state.labelSign;
    for (const end = t + O.unlockMs + 200; t < end; t += 33) p.update(labelled(palm, wrong), ASPECT, t);
    expect(p.state.labelSign).toBe(-before);
  });

  it('unsure labels (under voteScore) neither lock nor unlock', () => {
    const p = new HandPoseTracker();
    const palm = rotated(OPEN_HAND, 0, ASPECT);
    let t = 0;
    for (; t < 300; t += 33) p.update(labelled(palm, own), ASPECT, t);
    for (const end = t + 3000; t < end; t += 33) expect(p.update(labelled(palm, wrong, O.voteScore - 0.1), ASPECT, t).orientation).toBe('palm');
  });
});

describe('no palm↔back jump without passing side-on', () => {
  /** The image flipped left-right about the wrist: the same hand drawn with the other face towards the camera. */
  const flipped = (h: HandFrame) => otherHand(h);

  it(`a flipped skeleton (palm → back in one frame) is held as palm for ${O.jumpHoldMs} ms, then believed`, () => {
    const p = new HandPoseTracker();
    const palm = labelled(rotated(OPEN_HAND, 0, ASPECT), own);
    let t = 0;
    for (; t < 600; t += 33) p.update(palm, ASPECT, t);
    expect(p.state.orientation).toBe('palm');
    const from = t;
    for (; t < from + O.jumpHoldMs - 50; t += 33) {
      const s = p.update(flipped(palm), ASPECT, t);
      expect(s.orientation, `${t - from} ms`).toBe('palm');
      expect(s.flipPending).toBe(true);
    }
    for (; t < from + O.jumpHoldMs + 100; t += 33) p.update(flipped(palm), ASPECT, t);
    expect(p.state.orientation).toBe('back');
    expect(p.state.flipPending).toBe(false);
  });

  it('a real turn (through side-on) is followed at once', () => {
    const p = new HandPoseTracker();
    let t = 0;
    let last = p.state;
    for (let deg = 0; deg <= 180; deg += 10, t += 33) last = p.update(labelled(rotated(OPEN_HAND, deg, ASPECT), own), ASPECT, t);
    expect(last.orientation).toBe('back');
    expect(last.flipPending).toBe(false);
  });
});

describe('two hands of one player are never both left or both right', () => {
  const left = placed(OPEN_HAND, 0.3, 0.6);
  const right = placed(otherHand(OPEN_HAND), 0.7, 0.6);

  it('both confidently "Left": the less sure one is read as the other hand', () => {
    const hands = [
      { id: 1, hand: labelled(left, 'Left', 0.98), status: 'tracked' as const },
      { id: 2, hand: labelled(right, 'Left', 0.9), status: 'tracked' as const },
    ];
    expect(sameLabelFix(hands)).toBe(2);
  });

  it('different labels, unsure labels, one hand, or a much smaller hand (a phantom copy): nothing changes', () => {
    const t = 'tracked' as const;
    expect(sameLabelFix([{ id: 1, hand: labelled(left, 'Left'), status: t }, { id: 2, hand: labelled(right, 'Right'), status: t }])).toBeNull();
    expect(sameLabelFix([{ id: 1, hand: labelled(left, 'Left', 0.6), status: t }, { id: 2, hand: labelled(right, 'Left', 0.95), status: t }])).toBeNull();
    expect(sameLabelFix([{ id: 1, hand: labelled(left, 'Left'), status: t }])).toBeNull();
    const tiny = placed(otherHand(OPEN_HAND), 0.7, 0.6, 0.3);
    expect(sameLabelFix([{ id: 1, hand: labelled(left, 'Left', 0.98), status: t }, { id: 2, hand: labelled(tiny, 'Left', 0.9), status: t }])).toBeNull();
  });
});
