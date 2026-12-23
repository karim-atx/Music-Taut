/**
 * Keeping a hand through hard angles, edges and overlaps (recognition audit,
 * round 2): HandPersistence (coasting.ts) on synthetic hands that turn, tilt, cross, overlap, slide
 * out of the image or are found twice.
 */
import { describe, expect, it } from 'vitest';
import { HandPersistence, handSizePx, isDuplicate, type TrackedHand } from '../../src/tracking/coasting';
import { LM, type HandFrame } from '../../src/tracking/types';
import { loadPinchTest } from '../helpers/pinchReport';
import { OPEN_HAND, otherHand, placed, rotated } from '../helpers/synthetic';

const SIZE = { width: 640, height: 480 };
const ASPECT = SIZE.width / SIZE.height;
/** At 12 processed frames per second, like the Round 2 laptop. */
const DT = 83;
const persistence = () => new HandPersistence({ imageSize: () => SIZE, smooth: false });

const clone = (h: HandFrame): HandFrame => ({
  landmarks: h.landmarks.map((p) => ({ ...p })),
  worldLandmarks: h.worldLandmarks.map((p) => ({ ...p })),
  handedness: { ...h.handedness },
});

/** The hand in the middle of the image (its wrist at 0.5, 0.7), so it stays in view however it turns. */
const CENTRED = placed(OPEN_HAND, 0.5, 0.7);

/** MediaPipe misjudging the hand's world size (all world landmarks scaled about the wrist), image unchanged. */
function worldScaled(h: HandFrame, k: number): HandFrame {
  const c = clone(h);
  const w = c.worldLandmarks[LM.WRIST]!;
  c.worldLandmarks = c.worldLandmarks.map((p) => ({ x: w.x + (p.x - w.x) * k, y: w.y + (p.y - w.y) * k, z: w.z + (p.z - w.z) * k }));
  return c;
}

const withLabel = (h: HandFrame, label: 'Left' | 'Right', score = 0.97): HandFrame => ({ ...clone(h), handedness: { label, score } });
const shiftedBy = (h: HandFrame, dx: number, dy = 0): HandFrame => ({ ...clone(h), landmarks: h.landmarks.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) });

describe('turning the hand fully over keeps it (one id)', () => {
  /** Yaw from palm (0°) through side-on (90°) to back (180°) and back again, in 15° steps, 2 frames each. */
  const yaws: number[] = [];
  for (let d = 0; d <= 180; d += 15) yaws.push(d, d);
  for (let d = 165; d >= 0; d -= 15) yaws.push(d, d);
  /** MediaPipe's world size drifts edge-on (as in the pinch tests: all bones 20–35% off together). */
  const drift = (deg: number) => (Math.abs(deg - 90) <= 30 ? 1.35 : 1);

  it('palm → side → back → side → palm, with the world size drifting edge-on: one id', () => {
    const hp = persistence();
    const ids = new Set<number>();
    yaws.forEach((deg, i) => {
      for (const h of hp.update([worldScaled(rotated(CENTRED, deg, ASPECT), drift(deg))], i * DT)) ids.add(h.id);
    });
    expect([...ids]).toEqual([1]);
  });

  it('a short gap of missing frames edge-on (MediaPipe returns nothing for a frame) keeps the same id', () => {
    const hp = persistence();
    const ids = new Set<number>();
    let t = 0;
    let gapDone = false;
    let coasted = 0;
    for (const deg of yaws) {
      // Edge-on on the way over (90°): nothing found for a frame.
      if (deg === 90 && !gapDone) {
        coasted += hp.update([], t).filter((h) => h.status === 'coasting').length;
        t += DT;
        gapDone = true;
      }
      for (const h of hp.update([rotated(CENTRED, deg, ASPECT)], t)) ids.add(h.id);
      t += DT;
    }
    expect(coasted).toBe(1);
    expect([...ids]).toEqual([1]);
  });
});

describe('hands at the edge of the image', () => {
  it('a hand sliding out of the image (landmarks beyond 1) keeps one id until it is gone', () => {
    const hp = persistence();
    const ids = new Set<number>();
    let t = 0;
    let outside = 0;
    // Moving right at 0.6 image widths per second; MediaPipe finds it while its wrist is in the image.
    for (let x = 0.55; x < 1.02; x += 0.6 * (DT / 1000), t += DT) {
      const h = placed(CENTRED, x, 0.7);
      if (h.landmarks.some((p) => p.x > 1)) outside++;
      for (const s of hp.update(x < 1 ? [h] : [], t)) ids.add(s.id);
    }
    expect(outside).toBeGreaterThan(3);
    expect([...ids]).toEqual([1]);
    for (let i = 0; i < 12; i++, t += DT) hp.update([], t);
    expect(hp.view(t)).toEqual([]);
  });
});

describe('two hands crossing and overlapping', () => {
  const A = withLabel(OPEN_HAND, 'Right');
  const B = withLabel(otherHand(OPEN_HAND), 'Left');
  /** Wrists at x and 1 − x, at the same height: the hands cross at x = 0.5. */
  const pair = (x: number) => [placed(A, x, 0.7), placed(B, 1 - x, 0.7)] as const;

  const run = (hide: (i: number, x: number) => 'both' | 'a' | 'b' | 'none', swapOrder = true) => {
    const hp = persistence();
    let first: TrackedHand[] = [];
    let last: TrackedHand[] = [];
    let i = 0;
    for (let x = 0.3; x <= 0.7 + 1e-9; x += 0.4 / 24, i++) {
      const [a, b] = pair(x);
      const shown = hide(i, x);
      const dets = shown === 'both' ? [a, b] : shown === 'a' ? [a] : shown === 'b' ? [b] : [];
      const out = hp.update(swapOrder && i % 2 ? [...dets].reverse() : dets, i * 33);
      if (i === 0) first = out;
      last = out.filter((h) => h.status === 'tracked');
    }
    const idOf = (hands: TrackedHand[], label: 'Left' | 'Right') => hands.find((h) => h.hand.handedness.label === label)?.id;
    return { first, last, idOf };
  };

  it('crossing paths, listed in either order: each hand keeps its id, and no third hand appears', () => {
    const { first, last, idOf } = run(() => 'both');
    expect(last).toHaveLength(2);
    expect(idOf(last, 'Right')).toBe(idOf(first, 'Right'));
    expect(idOf(last, 'Left')).toBe(idOf(first, 'Left'));
  });

  it('one hand hidden behind the other for 2 frames at the crossing point comes back with its own id', () => {
    const { first, last, idOf } = run((i) => (i >= 11 && i <= 12 ? 'a' : 'both'));
    expect(last).toHaveLength(2);
    expect(idOf(last, 'Right')).toBe(idOf(first, 'Right'));
    expect(idOf(last, 'Left')).toBe(idOf(first, 'Left'));
  });

  it('two real hands overlapping at the crossing are not merged (not duplicates of each other)', () => {
    const [a, b] = pair(0.5);
    expect(isDuplicate(a, b, SIZE.width, SIZE.height)).toBe(false);
    expect(isDuplicate(b, a, SIZE.width, SIZE.height)).toBe(false);
  });

  it('the left/right label breaks a tie only where position cannot tell', () => {
    // Two hands 0.2 of the image apart for 8 frames: each builds a confident label vote.
    const build = () => {
      const p = persistence();
      let t = 0;
      let idR = 0;
      let idL = 0;
      for (let i = 0; i < 8; i++, t += DT) {
        const out = p.update([withLabel(placed(A, 0.4, 0.7), 'Right'), withLabel(placed(A, 0.6, 0.7), 'Left')], t);
        idR = out.find((h) => h.hand.handedness.label === 'Right')!.id;
        idL = out.find((h) => h.hand.handedness.label === 'Left')!.id;
      }
      return { p, t, idR, idL };
    };
    const after = (x: number, label: 'Left' | 'Right') => {
      const b = build();
      const id = b.p.update([withLabel(placed(A, x, 0.7), label)], b.t).find((h) => h.status === 'tracked')!.id;
      return { ...b, id };
    };
    // One detection halfway between them (as near to both): its label decides.
    const l = after(0.5, 'Left');
    expect(l.id).toBe(l.idL);
    const r = after(0.5, 'Right');
    expect(r.id).toBe(r.idR);
    // Right on one hand: position decides, whatever the label says.
    const near = after(0.41, 'Left');
    expect(near.id).toBe(near.idR);
  });

});

describe('duplicate detections of one hand', () => {
  it('two nearly identical detections make one hand, not a phantom second one', () => {
    const hp = persistence();
    for (let i = 0; i < 6; i++) {
      const out = hp.update([CENTRED, shiftedBy(CENTRED, 0.004, -0.003)], i * DT);
      expect(out).toHaveLength(1);
    }
  });

  it('the fingers of a hand found again as a small hand inside its box are dropped (laptop side-on phantom)', () => {
    const hp = persistence();
    const id = hp.update([CENTRED], 0)[0]!.id;
    // A small "hand" (0.45 × the size) over the upper part of the hand's box.
    const tips = CENTRED.landmarks[LM.MIDDLE_TIP]!;
    const phantom = placed(CENTRED, CENTRED.landmarks[LM.MIDDLE_MCP]!.x, (CENTRED.landmarks[LM.MIDDLE_MCP]!.y + tips.y) / 2 + 0.05, 0.45);
    expect(isDuplicate(CENTRED, phantom, SIZE.width, SIZE.height)).toBe(true);
    for (let i = 1; i < 6; i++) expect(hp.update([phantom, CENTRED], i * DT).map((h) => h.id)).toEqual([id]);
  });

  it('a real second hand next to the first is still found', () => {
    const hp = persistence();
    hp.update([CENTRED], 0);
    const size = handSizePx(CENTRED, SIZE.width, SIZE.height);
    const second = placed(otherHand(CENTRED), 0.5 + (1.6 * size) / SIZE.width, 0.7);
    expect(isDuplicate(CENTRED, second, SIZE.width, SIZE.height)).toBe(false);
    expect(hp.update([CENTRED, second], DT)).toHaveLength(2);
  });
});

describe('a hand that is gone', () => {
  it('a hand missed by results (empty ones) for longer than the window comes back as a new hand', () => {
    const hp = persistence();
    let id = 0;
    for (let i = 0; i < 10; i++) id = hp.update([CENTRED], i * DT)[0]!.id;
    let t = 9 * DT;
    for (let i = 0; i < 8; i++) hp.update([], (t += DT));
    expect(hp.update([CENTRED], (t += DT))[0]!.id).not.toBe(id);
  });
});

describe('the pinch-test recordings (Round 2, palm / side / back blocks and turns between them)', () => {
  // A new id when the other hand comes into view, the person switches hands, no result came for 500 ms (laptop, six
  // times), or a phantom over the fingers side-on comes and goes.
  it.each([
    ['laptop', 16],
    ['phone', 8],
  ] as const)('%s: at most %i hand ids over the whole test', (device, maxIds) => {
    const rec = loadPinchTest(device);
    const hp = new HandPersistence({ imageSize: () => rec.source });
    const ids = new Set<number>();
    for (const f of rec.frames) for (const h of hp.update(f.hands, f.t)) ids.add(h.id);
    expect(ids.size).toBeLessThanOrEqual(maxIds);
  });
});
