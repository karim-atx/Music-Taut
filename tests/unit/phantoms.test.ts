/**
 * The phantom-hand rules (Round 2, PLAN.md "Phantom hands"): a new hand is
 * shown only after 3 detections in a row (unless it comes back where a hand
 * was just lost), and only if it is plausible: not tiny next to the other
 * hand, and near the person's hand or wrist when the pose sees them.
 * Synthetic hands; the recordings are in recognition.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { HandPersistence, handSizePx } from '../../src/tracking/coasting';
import { TRACKING } from '../../src/tracking/config';
import type { HandFrame, PoseFrame } from '../../src/tracking/types';
import { OPEN_HAND, otherHand, placed } from '../helpers/synthetic';
import { useProfile } from '../helpers/profile';

useProfile('tuned');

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

describe('confirmation (features.confirmFrames = 3)', () => {
  it('a hand seen in 1 or 2 frames is never shown; on the 3rd frame in a row it is', () => {
    expect(TRACKING.features.confirmFrames).toBe(3);
    const hp = make();
    const H = placed(OPEN_HAND, 0.5, 0.7);
    expect(shownIds(hp, [H], 0)).toEqual([]);
    expect(shownIds(hp, [H], DT)).toEqual([]);
    expect(shownIds(hp, [H], 2 * DT)).toHaveLength(1);
  });

  it('a flicker (2 frames, a miss, 2 frames) never shows a hand: an unconfirmed hand does not coast', () => {
    const hp = make();
    const H = placed(OPEN_HAND, 0.15, 0.2);
    let t = 0;
    for (const hands of [[H], [H], [], [H], [H], []]) {
      expect(shownIds(hp, hands, t), `t ${t}`).toEqual([]);
      t += DT;
    }
  });

  it('a confirmed hand lost for longer than coasting and found again where it was is shown at once', () => {
    const hp = make();
    const H = placed(OPEN_HAND, 0.5, 0.7);
    let t = 0;
    for (let i = 0; i < 4; i++, t += DT) shownIds(hp, [H], t);
    for (let i = 0; i < 8; i++, t += DT) shownIds(hp, [], t); // 660 ms: gone
    expect(shownIds(hp, [placed(OPEN_HAND, 0.52, 0.7)], t)).toHaveLength(1);
  });

  it('...but not somewhere else, nor after 1.5 s', () => {
    const away = make();
    const late = make();
    const H = placed(OPEN_HAND, 0.5, 0.7);
    let t = 0;
    for (let i = 0; i < 4; i++, t += DT) (shownIds(away, [H], t), shownIds(late, [H], t));
    for (let i = 0; i < 8; i++, t += DT) (shownIds(away, [], t), shownIds(late, [], t));
    // Over 1.5 hand sizes away (TRACKING.plausible.returnSizes).
    expect(shownIds(away, [placed(OPEN_HAND, 0.05, 0.3)], t)).toEqual([]);
    for (let i = 0; i < 12; i++, t += DT) shownIds(late, [], t);
    expect(shownIds(late, [H], t)).toEqual([]);
  });
});

describe('plausibility (features.plausibility)', () => {
  it('a tiny hand (under 7% of the image height) is never shown', () => {
    const hp = make();
    const tiny = placed(OPEN_HAND, 0.9, 0.1, 0.15);
    expect(handSizePx(tiny, SIZE.width, SIZE.height) / SIZE.height).toBeLessThan(TRACKING.plausible.minSize);
    for (let i = 0; i < 6; i++) expect(shownIds(hp, [tiny], i * DT)).toEqual([]);
    expect(hp.implausibleDropped).toBeGreaterThan(0);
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
