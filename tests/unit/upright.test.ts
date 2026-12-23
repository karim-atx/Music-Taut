/**
 * An upright phone sees the same hands as one on its side. Every limit on a hand's size is a share of the picture's
 * shorter side: against the height, an upright picture's long side, normal hands were dropped as phantoms and counted
 * as far away. The recording is a real player's hands (index pinches with both, 0.6–2.5 s in), upright and about 2 m
 * away.
 */
import { describe, expect, it } from 'vitest';
import { FAR_SIZE, FarSize } from '../../src/camera/farSize';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { sideShare } from '../../src/tracking/distanceHint';
import { handGain } from '../../src/tracking/oneEuro';
import { handSize } from '../../src/tracking/handBox';
import { loadFixture } from '../helpers/fixtures';
import { OPEN_HAND } from '../helpers/synthetic';

describe('upright pictures', () => {
  it('a player standing back makes a guitar string at the first try, and nothing before', () => {
    const rec = loadFixture('upright/far');
    const size = { width: rec.source.width, height: rec.source.height };
    expect(size.height).toBeGreaterThan(size.width);
    const pipe = new PlayPipeline(() => size);
    const made: { t: number; instrument: string }[] = [];
    let plucks = 0;
    for (const f of rec.frames) {
      const out = pipe.frame({ hands: f.hands, t: f.t, size, screen: null, mirrored: true, poses: undefined } as never);
      for (const e of out.strings) if (e.type === 'created') made.push({ t: f.t, instrument: e.string.instrument });
      plucks += out.plucks.length;
    }
    expect(made.map((m) => m.instrument)).toEqual(['guitar']);
    expect(made[0]!.t).toBeGreaterThan(550);
    expect(made[0]!.t).toBeLessThan(900);
    expect(plucks).toBeGreaterThan(0);
  });

  it('a hand at a normal distance does not count as far away', () => {
    // The same hand, 190 pixels long, in 960×1280: 15% of the height, 20% of the width.
    const k = 190 / 1280 / handSize(OPEN_HAND, 960 / 1280);
    const hand = { ...OPEN_HAND, landmarks: OPEN_HAND.landmarks.map((p) => ({ x: 0.5 + (p.x - 0.5) * k, y: 0.5 + (p.y - 0.5) * k, z: p.z })) };
    expect(handSize(hand, 960 / 1280)).toBeLessThan(FAR_SIZE.smallHand);
    const share = sideShare(hand, 960 / 1280);
    expect(share).toBeGreaterThan(FAR_SIZE.smallHand);
    const far = new FarSize();
    for (let t = 0; t < 20_000; t += 33) expect(far.update({ t, hand: share, fps: 30, busy: false, low: false })).toBeNull();
  });

  it('a hand is smoothed alike in both shapes, in every direction', () => {
    // Speed per hand size: gain × (share of the picture per pixel).
    const perPixel = (w: number, h: number, hand: number) => { const g = handGain(hand, w, h); return [g.x / w, g.y / h]; };
    const side = perPixel(1280, 720, 200);
    const up = perPixel(960, 1280, 200);
    for (const v of [...side, ...up]) expect(v).toBeCloseTo(0.3 / 200, 6);
    expect(handGain(0, 1280, 720)).toEqual({ x: 1, y: 1 });
  });
});
