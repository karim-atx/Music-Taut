/**
 * Keeping a hand through hard angles, edges and overlaps (recognition audit,
 * round 2): HandPersistence (coasting.ts) and the bad-frame check
 * (frameCheck.ts) on synthetic hands that turn, tilt, cross, overlap, slide
 * out of the image or are found twice.
 */
import { describe, expect, it } from 'vitest';
import { HandPersistence, handSizePx, isDuplicate, type PersistenceEvent, type TrackedHand } from '../../src/tracking/coasting';
import { TRACKING } from '../../src/tracking/config';
import { BONES, FrameChecker, KNUCKLE_BONES, boneLengths, palmDepth, palmLengthPx, palmScalePx, suspectBones, suspectBonesTurned } from '../../src/tracking/frameCheck';
import { LM, type HandFrame, type Point3 } from '../../src/tracking/types';
import { loadPinchTest } from '../helpers/pinchReport';
import { OPEN_HAND, otherHand, placed, rotated } from '../helpers/synthetic';
import { useProfile } from '../helpers/profile';

// These tests are about Round 1.5 mechanisms that the tuned configuration leaves off (bad-frame rules, longer and
// motion-aware coasting, matching extras, the hidden-finger hold): they run with the Round 1.5 settings.
useProfile('current');

const SIZE = { width: 640, height: 480 };
const ASPECT = SIZE.width / SIZE.height;
/** At 12 processed frames per second, like the Round 2 laptop. */
const DT = 83;
const persistence = (events?: PersistenceEvent[]) =>
  new HandPersistence({ imageSize: () => SIZE, smooth: false, ...(events ? { onEvent: (e: PersistenceEvent) => events.push(e) } : {}) });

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

  it('palm → side → back → side → palm, with the world size drifting edge-on: one id, no frame rejected', () => {
    const hp = persistence();
    const ids = new Set<number>();
    yaws.forEach((deg, i) => {
      for (const h of hp.update([worldScaled(rotated(CENTRED, deg, ASPECT), drift(deg))], i * DT)) ids.add(h.id);
    });
    expect([...ids]).toEqual([1]);
    expect(hp.rejectedFrames).toBe(0);
  });

  it('the same turn with the rotation-aware check off rejects frames (the check is what keeps them)', () => {
    const saved = TRACKING.rejection.turn.enabled;
    TRACKING.rejection.turn.enabled = false;
    try {
      const hp = persistence();
      yaws.forEach((deg, i) => hp.update([worldScaled(rotated(CENTRED, deg, ASPECT), drift(deg))], i * DT));
      expect(hp.rejectedFrames).toBeGreaterThan(0);
    } finally {
      TRACKING.rejection.turn.enabled = saved;
    }
  });

  it('a short gap of missing frames edge-on (MediaPipe returns nothing for 3 frames) keeps the same id', () => {
    const hp = persistence();
    const ids = new Set<number>();
    let t = 0;
    let gapDone = false;
    let coasted = 0;
    for (const deg of yaws) {
      // Edge-on on the way over (90°): nothing found for 3 frames (250 ms, inside the 5-frame window at 12 fps).
      if (deg === 90 && !gapDone) {
        for (let i = 0; i < 3; i++, t += DT) coasted += hp.update([], t).filter((h) => h.status === 'coasting').length;
        gapDone = true;
      }
      for (const h of hp.update([rotated(CENTRED, deg, ASPECT)], t)) ids.add(h.id);
      t += DT;
    }
    expect(coasted).toBe(3);
    expect([...ids]).toEqual([1]);
    expect(hp.coastMs).toBeGreaterThanOrEqual(3 * DT);
  });
});

/**
 * The hand tilted so its fingers point towards the camera by `deg` (about the
 * in-image axis across the palm, through the wrist). World landmarks are
 * rotated, image landmarks re-projected at the hand's own scale (as `rotated`
 * does for yaw). Tilted, the palm length and the hand's box shrink in the image.
 */
function tilted(h: HandFrame, deg: number): HandFrame {
  const c = clone(h);
  const w = h.worldLandmarks;
  const dx = w[LM.MIDDLE_MCP]!.x - w[LM.WRIST]!.x;
  const dy = w[LM.MIDDLE_MCP]!.y - w[LM.WRIST]!.y;
  const l = Math.hypot(dx, dy);
  const k = { x: -dy / l, y: dx / l, z: 0 };
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const rot = (p: Point3): Point3 => {
    const kv = { x: k.y * p.z - k.z * p.y, y: k.z * p.x - k.x * p.z, z: k.x * p.y - k.y * p.x };
    const d = k.x * p.x + k.y * p.y + k.z * p.z;
    return { x: p.x * cos + kv.x * sin + k.x * d * (1 - cos), y: p.y * cos + kv.y * sin + k.y * d * (1 - cos), z: p.z * cos + kv.z * sin + k.z * d * (1 - cos) };
  };
  let scale = 0;
  for (const [i, j] of [[0, 5], [0, 9], [0, 17], [5, 17]] as const) {
    const wl = Math.hypot(w[i]!.x - w[j]!.x, w[i]!.y - w[j]!.y, w[i]!.z - w[j]!.z);
    const im = Math.hypot((h.landmarks[i]!.x - h.landmarks[j]!.x) * ASPECT, h.landmarks[i]!.y - h.landmarks[j]!.y);
    scale = Math.max(scale, im / wl);
  }
  c.worldLandmarks = w.map(rot);
  const w0 = c.worldLandmarks[LM.WRIST]!;
  const i0 = h.landmarks[LM.WRIST]!;
  c.landmarks = c.worldLandmarks.map((p, i) => ({ x: i0.x + ((p.x - w0.x) * scale) / ASPECT, y: i0.y + (p.y - w0.y) * scale, z: h.landmarks[i]!.z }));
  return c;
}

describe('fingers pointing towards the camera (the hand shrinks in the image)', () => {
  it('the palm length nearly vanishes, but the rotation-stable palm size does not', () => {
    const flat = CENTRED;
    const steep = tilted(CENTRED, 80);
    const { width, height } = SIZE;
    expect(palmLengthPx(steep, width, height)).toBeLessThan(0.25 * palmLengthPx(flat, width, height));
    expect(palmScalePx(steep, width, height)).toBeGreaterThan(0.75 * palmScalePx(flat, width, height));
  });

  it('a tilted hand moving its fingertips normally is not rejected as a jump; a real jump still is', () => {
    const c = new FrameChecker(() => SIZE);
    const steep = tilted(CENTRED, 80);
    let t = 0;
    for (let i = 0; i < 5; i++, t += DT) expect(c.check(steep, t).ok).toBe(true);
    // Every fingertip moves by 40% of the knuckle width: far more than 1.5 palm lengths when the palm is foreshortened.
    const width = Math.hypot((steep.landmarks[5]!.x - steep.landmarks[17]!.x) * SIZE.width, (steep.landmarks[5]!.y - steep.landmarks[17]!.y) * SIZE.height);
    const wiggle = clone(steep);
    for (const i of [4, 8, 12, 16, 20]) wiggle.landmarks[i] = { ...wiggle.landmarks[i]!, y: wiggle.landmarks[i]!.y + (0.4 * width) / SIZE.height };
    expect(0.4 * width).toBeGreaterThan(1.5 * palmLengthPx(steep, SIZE.width, SIZE.height) * (DT / (1000 / 30)));
    expect(c.check(wiggle, (t += DT)).ok).toBe(true);
    // The whole hand 6 palm sizes away in one frame is still a jump.
    const jump = shiftedBy(steep, (6 * palmScalePx(steep, SIZE.width, SIZE.height)) / SIZE.width);
    expect(c.check(jump, (t += DT))).toEqual({ ok: false, reason: 'jump' });
  });

  it('a hand lost while tilted (its box shrunk) and found again 1.3 hand sizes away keeps its id', () => {
    const hp = persistence();
    const full = handSizePx(CENTRED, SIZE.width, SIZE.height);
    let t = 0;
    let id = 0;
    for (const deg of [0, 0, 0, 0, 20, 40, 60, 75, 80, 80, 80, 80]) {
      id = hp.update([tilted(CENTRED, deg)], t)[0]!.id;
      t += DT;
    }
    const small = handSizePx(tilted(CENTRED, 80), SIZE.width, SIZE.height);
    expect(small).toBeLessThan(0.8 * full);
    // Lost for 2 frames, then found again, tilted back a little, 1.3 full hand sizes lower: more than the 1.5-size
    // radius in its tilted size, within it in its rotation-stable size.
    expect((1.3 * full) / small).toBeGreaterThan(TRACKING.matching.sizes);
    hp.update([], t);
    hp.update([], (t += DT));
    const back = shiftedBy(tilted(CENTRED, 70), 0, (1.3 * full) / SIZE.height);
    const after = hp.update([back], (t += DT));
    expect(after.filter((h) => h.status === 'tracked').map((h) => h.id)).toEqual([id]);
  });
});

describe('the rotation-aware bad-frame check', () => {
  const hand = rotated(CENTRED, 80, ASPECT);
  const warm = (c: FrameChecker, h: HandFrame) => {
    for (let i = 0; i < 5; i++) expect(c.check(h, i * DT).ok).toBe(true);
    return 5 * DT;
  };
  /** Bone `i` (of BONES) set to `k` × its length by moving its far end, with everything beyond it. */
  const stretched = (h: HandFrame, bones: number[], k: number): HandFrame => {
    const c = clone(h);
    for (const b of bones) {
      const [i, j] = BONES[b]!;
      const a = c.worldLandmarks[i]!;
      const p = c.worldLandmarks[j]!;
      const d: Point3 = { x: (p.x - a.x) * (k - 1), y: (p.y - a.y) * (k - 1), z: (p.z - a.z) * (k - 1) };
      c.worldLandmarks[j] = { x: p.x + d.x, y: p.y + d.y, z: p.z + d.z };
    }
    return c;
  };
  const tipBones = BONES.map(([, b], i) => ([4, 8, 12, 16, 20].includes(b) ? i : -1)).filter((i) => i >= 0);

  it('edge-on: a frame with only its overall world size off by 35% is accepted; palm-on it is still rejected', () => {
    expect(Math.abs(palmDepth(hand))).toBeLessThan(TRACKING.rejection.turn.edgeOnDepth);
    const side = new FrameChecker(() => SIZE);
    expect(side.check(worldScaled(hand, 1.35), warm(side, hand)).ok).toBe(true);
    const palm = new FrameChecker(() => SIZE);
    expect(Math.abs(palmDepth(CENTRED))).toBeGreaterThan(0.9);
    expect(palm.check(worldScaled(CENTRED, 1.35), warm(palm, CENTRED))).toEqual({ ok: false, reason: 'bones' });
  });

  it('turning: a frame whose palm turned by a quarter since the last accepted one gets the same allowance', () => {
    const c = new FrameChecker(() => SIZE);
    const t = warm(c, rotated(CENTRED, 20, ASPECT));
    // 20° → 50°: |palm depth| 0.94 → 0.64, neither edge-on.
    expect(Math.abs(palmDepth(rotated(CENTRED, 50, ASPECT)))).toBeGreaterThan(TRACKING.rejection.turn.edgeOnDepth);
    expect(c.check(worldScaled(rotated(CENTRED, 50, ASPECT), 1.35), t).ok).toBe(true);
  });

  it('edge-on, the knuckle bones (along the depth axis) may read twice their length', () => {
    const c = new FrameChecker(() => SIZE);
    const t = warm(c, hand);
    // Four fingertip bones 1.5× plus the middle–ring knuckle bone 2.2×: 5 suspect bones (rejected by the usual
    // check), but 4 once the knuckle bones are left out, and none of the others is off by 2×.
    const odd = stretched(hand, tipBones.slice(0, 4), 1.5);
    const knuckles = clone(odd);
    // Middle and ring fingers moved off the palm plane in opposite directions (learned depth going wrong):
    // index–middle and ring–pinky about 1.4×, middle–ring about 2.2× as long; no finger bone changes.
    const w = knuckles.worldLandmarks;
    const u = (p: Point3, q: Point3) => [q.x - p.x, q.y - p.y, q.z - p.z] as const;
    const [ax, ay, az] = u(w[0]!, w[5]!);
    const [bx, by, bz] = u(w[0]!, w[17]!);
    const n = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
    const nl = Math.hypot(n[0]!, n[1]!, n[2]!);
    const gap = boneLengths(hand)[KNUCKLE_BONES[1]!]!;
    for (const [from, sign] of [[9, 1], [13, -1]] as const)
      for (let i = from; i < from + 4; i++) w[i] = { x: w[i]!.x + (sign * gap * n[0]!) / nl, y: w[i]!.y + (sign * gap * n[1]!) / nl, z: w[i]!.z + (sign * gap * n[2]!) / nl };
    const ratio = KNUCKLE_BONES.map((b) => boneLengths(knuckles)[b]! / boneLengths(hand)[b]!);
    expect(Math.max(...ratio)).toBeGreaterThan(2);
    expect(suspectBones(boneLengths(knuckles), boneLengths(hand), false)).toBeGreaterThanOrEqual(TRACKING.rejection.badBones);
    expect(c.check(knuckles, t).ok).toBe(true);
  });

  it('still rejects broken frames edge-on: 5 finger bones off by 50%, one bone 2.5×, or the whole hand 1.6×', () => {
    const c1 = new FrameChecker(() => SIZE);
    expect(c1.check(stretched(hand, tipBones, 1.5), warm(c1, hand))).toEqual({ ok: false, reason: 'bones' });
    const c2 = new FrameChecker(() => SIZE);
    expect(c2.check(worldScaled(stretched(hand, tipBones.slice(0, 1), 2.5), 1.35), warm(c2, hand))).toEqual({ ok: false, reason: 'bones' });
    const c3 = new FrameChecker(() => SIZE);
    expect(c3.check(worldScaled(hand, 1.6), warm(c3, hand))).toEqual({ ok: false, reason: 'bones' });
    // suspectBonesTurned: Infinity for a scale or a single bone past its limits.
    const avg = boneLengths(hand);
    expect(suspectBonesTurned(boneLengths(worldScaled(hand, 1.35)), avg, KNUCKLE_BONES)).toBe(0);
    expect(suspectBonesTurned(boneLengths(worldScaled(hand, 1.6)), avg, KNUCKLE_BONES)).toBe(Infinity);
    expect(suspectBonesTurned(boneLengths(stretched(hand, tipBones.slice(0, 1), 2.5)), avg, null)).toBe(Infinity);
  });
});

describe('hands at the edge of the image', () => {
  it('a hand sliding out of the image (landmarks beyond 1) is never rejected and keeps one id until it is gone', () => {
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
    expect(hp.rejectedFrames).toBe(0);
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
    return { hp, first, last, idOf };
  };

  it('crossing paths, listed in either order: each hand keeps its id, and no third hand appears', () => {
    const { hp, first, last, idOf } = run(() => 'both');
    expect(last).toHaveLength(2);
    expect(idOf(last, 'Right')).toBe(idOf(first, 'Right'));
    expect(idOf(last, 'Left')).toBe(idOf(first, 'Left'));
    expect(hp.duplicatesDropped).toBe(0);
  });

  it('one hand hidden behind the other for 3 frames at the crossing point comes back with its own id', () => {
    const { first, last, idOf } = run((i) => (i >= 11 && i <= 13 ? 'a' : 'both'));
    expect(last).toHaveLength(2);
    expect(idOf(last, 'Right')).toBe(idOf(first, 'Right'));
    expect(idOf(last, 'Left')).toBe(idOf(first, 'Left'));
  });

  it('two real hands overlapping at the crossing are not merged (not duplicates of each other)', () => {
    const [a, b] = pair(0.5);
    expect(isDuplicate(a, b, SIZE.width, SIZE.height)).toBe(false);
    expect(isDuplicate(b, a, SIZE.width, SIZE.height)).toBe(false);
  });

  it('the left/right label breaks a tie only where position cannot tell (features.labelTiebreak)', () => {
    TRACKING.features.labelTiebreak = true;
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

  it('a lost hand does not take a detection right next to another hand (a stray copy of that hand)', () => {
    const hp = persistence();
    const size = handSizePx(A, SIZE.width, SIZE.height);
    const left = (t: number) => shiftedBy(placed(A, 0.1, 0.7), (2 * size * (t / 1000)) / SIZE.width);
    const right = withLabel(placed(A, 0.75, 0.7), 'Right');
    let t = 0;
    let idL = 0;
    let idR = 0;
    for (let i = 0; i < 8; i++, t += DT) {
      const out = hp.update([withLabel(left(t), 'Left'), right], t);
      idL = out.find((h) => h.hand.handedness.label === 'Left')!.id;
      idR = out.find((h) => h.hand.landmarks[0]!.x === right.landmarks[0]!.x)!.id;
    }
    hp.update([right], t);
    t += DT;
    // The left hand is lost; a copy of the right hand shows up 0.4 hand sizes from it (same label, so the label
    // rule does not apply): within the lost left hand's grown radius, but it is the right hand's.
    const copy = withLabel(shiftedBy(right, (-0.4 * size) / SIZE.width), 'Left', 0.6);
    const out = hp.update([right, copy], t);
    expect(out.find((h) => h.id === idL)!.status).toBe('coasting');
    expect(out.find((h) => h.id === idR)!.status).toBe('tracked');
    // …and it is not made a new hand either.
    expect(out).toHaveLength(2);
  });
});

describe('duplicate detections of one hand', () => {
  it('two nearly identical detections make one hand, not a phantom second one', () => {
    const events: PersistenceEvent[] = [];
    const hp = persistence(events);
    for (let i = 0; i < 6; i++) {
      const out = hp.update([CENTRED, shiftedBy(CENTRED, 0.004, -0.003)], i * DT);
      expect(out).toHaveLength(1);
    }
    expect(hp.duplicatesDropped).toBe(6);
    expect(events.filter((e) => e.kind === 'new')).toHaveLength(1);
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

describe('stalls (no detection result at all)', () => {
  it('a 600 ms stall (longer than the coasting window) does not drop the hands: the same id carries on', () => {
    const hp = persistence();
    let id = 0;
    for (let i = 0; i < 10; i++) id = hp.update([CENTRED], i * DT)[0]!.id;
    const t = 9 * DT + 600;
    expect(600).toBeGreaterThan(hp.coastMs);
    expect(hp.update([shiftedBy(CENTRED, 0.01)], t).map((h) => [h.id, h.status])).toEqual([[id, 'tracked']]);
  });

  it('a hand missed by results (empty ones) for longer than the window is gone, as before', () => {
    const hp = persistence();
    let id = 0;
    for (let i = 0; i < 10; i++) id = hp.update([CENTRED], i * DT)[0]!.id;
    let t = 9 * DT;
    for (let i = 0; i < 8; i++) hp.update([], (t += DT));
    expect(hp.update([CENTRED], (t += DT))[0]!.id).not.toBe(id);
  });
});

describe('the pinch-test recordings (Round 2, palm / side / back blocks and turns between them)', () => {
  // Before this round: laptop 19 hand ids and 35 rejected frames, phone 9 and 175. The laptop's extra ids came from
  // six 500 ms stalls (no result at all) and a phantom "hand" over the fingers side-on, found again and again; the
  // phone's rejections from a resting hand cut off at the bottom edge whose palm looked a few pixels long (98 "jumps").
  // What is left: a new id only when the other hand comes into view or the person switches hands.
  it.each([
    ['laptop', 6, 25],
    ['phone', 7, 49],
  ] as const)('%s: at most %i hand ids and %i rejected frames over the whole test', (device, maxIds, maxRejected) => {
    const rec = loadPinchTest(device);
    const hp = new HandPersistence({ imageSize: () => rec.source });
    const ids = new Set<number>();
    for (const f of rec.frames) for (const h of hp.update(f.hands, f.t)) ids.add(h.id);
    expect(ids.size).toBeLessThanOrEqual(maxIds);
    expect(hp.rejectedFrames).toBeLessThanOrEqual(maxRejected);
  });
});
