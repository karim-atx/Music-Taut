/**
 * The phantom-hand rules (PLAN.md "Phantom hands"): a new hand is shown only
 * if it is plausible: not tiny, also next to the other hand, and near the
 * person's hand or wrist when the pose sees them.
 * Synthetic hands; the recordings are in recognition.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { HandPersistence, handSizePx } from '../../src/tracking/coasting';
import { TRACKING } from '../../src/tracking/config';
import type { HandFrame, PoseFrame } from '../../src/tracking/types';
import { OPEN_HAND, otherHand, placed } from '../helpers/synthetic';

const SIZE = { width: 640, height: 480 };
const DT = 83;
const make = () => new HandPersistence({ imageSize: () => SIZE, smooth: false });
const shownIds = (hp: HandPersistence, hands: HandFrame[], t: number, poses: PoseFrame[] | null = null) =>
  hp.update(hands, t, poses).map((h) => h.id);
const pose = (wx: number, wy: number): PoseFrame => ({
  wrists: [{ x: wx, y: wy }, null],
  centre: { x: wx, y: wy - 0.3 },
  box: { x0: wx - 0.2, y0: wy - 0.5, x1: wx + 0.2, y1: 1 },
  hands: [{ x: wx, y: wy - 0.08, size: 0.2 }, null],
});

describe('plausibility', () => {
  it('a tiny hand (under 7% of the image height) is never shown', () => {
    const hp = make();
    const tiny = placed(OPEN_HAND, 0.9, 0.1, 0.15);
    expect(handSizePx(tiny, SIZE.width, SIZE.height) / SIZE.height).toBeLessThan(TRACKING.plausible.minSize);
    for (let i = 0; i < 6; i++) expect(shownIds(hp, [tiny], i * DT)).toEqual([]);
  });

  it('a second hand much smaller than the first (under 40% of its size) is never shown: the "hand on the ear"', () => {
    const hp = make();
    const big = placed(OPEN_HAND, 0.4, 0.8, 1.6);
    const small = placed(otherHand(OPEN_HAND), 0.8, 0.2, 0.5);
    let ids: number[] = [];
    for (let i = 0; i < 6; i++) ids = shownIds(hp, [big, small], i * DT);
    expect(ids).toHaveLength(1);
  });

  it('when the pose sees the person, a new hand far from their hands and wrists is not shown; one near them is', () => {
    const far = make();
    const near = make();
    const P = [pose(0.5, 0.75)];
    let a: number[] = [];
    let b: number[] = [];
    for (let i = 0; i < 6; i++) {
      a = shownIds(far, [placed(OPEN_HAND, 0.1, 0.25)], i * DT, i % 2 ? null : P);
      b = shownIds(near, [placed(OPEN_HAND, 0.5, 0.75)], i * DT, i % 2 ? null : P);
    }
    expect(a).toEqual([]);
    expect(b).toHaveLength(1);
  });

  it('without a pose result the pose rule does not apply (a real hand is not lost when the pose is slow)', () => {
    const hp = make();
    let ids: number[] = [];
    for (let i = 0; i < 4; i++) ids = shownIds(hp, [placed(OPEN_HAND, 0.1, 0.6)], i * DT);
    expect(ids).toHaveLength(1);
  });
});
