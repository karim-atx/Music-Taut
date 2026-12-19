/**
 * Synthetic hands for tests, built from a real open hand in still.json.
 * Fingertips are moved onto the thumb tip (in both image and world
 * coordinates) to make pinches; hands are moved and scaled in the image.
 */
import { type LandmarkRecording as Recording } from '../../src/dev/recordingFormat';
import type { Finger } from '../../src/model/instruments';
import { TIP } from '../../src/gestures/pinch';
import { LM, type HandFrame, type LandmarkFrame, type Point3 } from '../../src/tracking/types';
import { loadFixture } from './fixtures';

export const loadRecording = (name: string): Recording =>
  loadFixture(`recordings/${name}`);

/** A real, relaxed open hand (every fingertip 8+ cm from the thumb tip). */
export const OPEN_HAND: HandFrame = loadRecording('still').frames.find((f) => f.hands.length === 1)!.hands[0]!;

const clone = (h: HandFrame): HandFrame => ({
  landmarks: h.landmarks.map((p) => ({ ...p })),
  worldLandmarks: h.worldLandmarks.map((p) => ({ ...p })),
  handedness: { ...h.handedness },
});

/** The hand mirrored left-right (the other hand), with the other handedness label. */
export function otherHand(h: HandFrame = OPEN_HAND): HandFrame {
  const c = clone(h);
  const cx = c.landmarks[LM.WRIST]!.x;
  c.landmarks = c.landmarks.map((p) => ({ ...p, x: 2 * cx - p.x }));
  c.worldLandmarks = c.worldLandmarks.map((p) => ({ ...p, x: -p.x }));
  c.handedness = { label: h.handedness.label === 'Left' ? 'Right' : 'Left', score: h.handedness.score };
  return c;
}

/**
 * Moves fingertips onto the thumb tip so they touch at `gapM` metres (world)
 * and nearly touch in the image.
 */
export function pinching(h: HandFrame, fingers: Finger | Finger[], gapM = 0.01, imageK = 0.1): HandFrame {
  const c = clone(h);
  const thumbW = c.worldLandmarks[LM.THUMB_TIP]!;
  const thumbI = c.landmarks[LM.THUMB_TIP]!;
  for (const f of Array.isArray(fingers) ? fingers : [fingers]) {
    const i = TIP[f];
    const w = c.worldLandmarks[i]!;
    const d = Math.hypot(w.x - thumbW.x, w.y - thumbW.y, w.z - thumbW.z) || 1;
    const k = gapM / d;
    const tipW = { x: thumbW.x + (w.x - thumbW.x) * k, y: thumbW.y + (w.y - thumbW.y) * k, z: thumbW.z + (w.z - thumbW.z) * k };
    const p = c.landmarks[i]!;
    const tipI = { x: thumbI.x + (p.x - thumbI.x) * imageK, y: thumbI.y + (p.y - thumbI.y) * imageK, z: p.z };
    // The finger bends towards the thumb: its end and middle joints follow part of the tip's move, as in a real pinch.
    for (const [j, share] of [[i - 1, 0.6], [i - 2, 0.25]] as const) {
      const a = c.worldLandmarks[j]!;
      c.worldLandmarks[j] = { x: a.x + (tipW.x - w.x) * share, y: a.y + (tipW.y - w.y) * share, z: a.z + (tipW.z - w.z) * share };
      const b = c.landmarks[j]!;
      c.landmarks[j] = { x: b.x + (tipI.x - p.x) * share, y: b.y + (tipI.y - p.y) * share, z: b.z };
    }
    c.worldLandmarks[i] = tipW;
    c.landmarks[i] = tipI;
  }
  return c;
}

/** The fingertip set to a given thumb distance in metres (for threshold tests). */
export function withGap(h: HandFrame, f: Finger, gapM: number): HandFrame {
  return pinching(h, f, gapM);
}

/** Moves the hand so its wrist is at (x, y) in the image (0..1), optionally scaled about the wrist. */
export function placed(h: HandFrame, x: number, y: number, scale = 1): HandFrame {
  const c = clone(h);
  const w = c.landmarks[LM.WRIST]!;
  c.landmarks = c.landmarks.map((p: Point3) => ({ x: x + (p.x - w.x) * scale, y: y + (p.y - w.y) * scale, z: p.z }));
  return c;
}

/** Moves the hand so its pinch point (thumb tip) is at (x, y). */
export function thumbAt(h: HandFrame, x: number, y: number): HandFrame {
  const t = h.landmarks[LM.THUMB_TIP]!;
  const w = h.landmarks[LM.WRIST]!;
  return placed(h, x + (w.x - t.x), y + (w.y - t.y));
}

/** Moves every landmark by (dx, dy). */
export function moved(h: HandFrame, dx: number, dy = 0): HandFrame {
  const c = clone(h);
  c.landmarks = c.landmarks.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
  return c;
}

export const SOURCE_640 = { width: 640, height: 480, mirrored: true, frameRate: 30 };

export function recording(frames: LandmarkFrame[], source = SOURCE_640): Recording {
  return { format: 'taut-landmarks', version: 1, recordedAt: '2026-12-17T12:00:00Z', source, frames } as Recording;
}

/**
 * A two-hand string, then a pluck:
 * - 0–300 ms: two open hands, apart;
 * - 300 ms: both pinch `fingers` (one per hand) at the same time;
 * - 300–800 ms: they move apart (stretch);
 * - 900 ms: both let go (pinned);
 * - from 1400 ms: the right hand moves away, then its index fingertip sweeps
 *   down across the middle of the string, fast.
 */
export function stringScenario(fingers: [Finger, Finger] = ['index', 'index'], dt = 33): LandmarkFrame[] {
  const left = OPEN_HAND;
  const right = otherHand(OPEN_HAND);
  const frames: LandmarkFrame[] = [];
  const y = 0.55;
  for (let t = 0; t <= 2400; t += dt) {
    const spread = t < 300 ? 0.12 : Math.min(0.2, 0.12 + ((t - 300) / 500) * 0.08);
    const pinched = t >= 300 && t < 900;
    let a = thumbAt(left, 0.5 - spread, y);
    let b = thumbAt(right, 0.5 + spread, y);
    if (pinched) {
      a = thumbAt(pinching(left, fingers[0]), 0.5 - spread, y);
      b = thumbAt(pinching(right, fingers[1]), 0.5 + spread, y);
    }
    const hands = [a];
    if (t < 1200) hands.push(b);
    else if (t >= 1400) {
      // Right hand returns above the string and sweeps its index tip down through it.
      const k = Math.min(1, (t - 1400) / 300);
      const tip = right.landmarks[LM.INDEX_TIP]!;
      const w = right.landmarks[LM.WRIST]!;
      const tx = 0.5;
      const ty = y - 0.15 + k * 0.3;
      hands.push(placed(right, tx + (w.x - tip.x), ty + (w.y - tip.y)));
    }
    frames.push({ t, hands });
  }
  return frames;
}

/**
 * One string made by both hands pinching `fingers` at height y, from t0; takes 1600 ms: the hands stay open for
 * 950 ms after letting go, past the re-grab grace (GESTURES.string.regrabMs), so the next string is a new one.
 */
function stringAt(fingers: [Finger, Finger], y: number, t0: number, dt: number, frames: LandmarkFrame[]): number {
  const left = OPEN_HAND;
  const right = otherHand(OPEN_HAND);
  for (let t = t0; t < t0 + 1600; t += dt) {
    const k = t - t0;
    const spread = 0.1 + Math.min(1, Math.max(0, (k - 100) / 400)) * 0.08;
    const pinched = k >= 100 && k < 650;
    const a = pinched ? pinching(left, fingers[0]) : left;
    const b = pinched ? pinching(right, fingers[1]) : right;
    frames.push({ t, hands: [thumbAt(a, 0.5 - spread, y), thumbAt(b, 0.5 + spread, y)] });
  }
  return t0 + 1600;
}

/**
 * Six strings (each instrument once), then both hands hold different
 * pinches (index, then middle 2 s later, so no new string is made) for
 * `holdMs`: two coloured hands (Bass) and six pinned strings.
 */
export function sixStringsScenario(holdMs = 8000, dt = 33): LandmarkFrame[] {
  const frames: LandmarkFrame[] = [];
  const pairs: [Finger, Finger][] = [
    ['index', 'index'],
    ['middle', 'middle'],
    ['ring', 'ring'],
    ['pinky', 'pinky'],
    ['index', 'middle'],
    ['index', 'pinky'],
  ];
  let t = 0;
  pairs.forEach((p, i) => (t = stringAt(p, 0.3 + i * 0.08, t, dt, frames)));
  const left = OPEN_HAND;
  const right = otherHand(OPEN_HAND);
  for (const t0 = t; t < t0 + holdMs; t += dt) {
    const a = t - t0 >= 100 ? pinching(left, 'index') : left;
    // 2 s apart: more than the arm window (GESTURES.string.armWindowMs, 1.5 s), so no string.
    const b = t - t0 >= 2100 ? pinching(right, 'middle') : right;
    frames.push({ t, hands: [thumbAt(a, 0.3, 0.5), thumbAt(b, 0.7, 0.5)] });
  }
  return frames;
}

/**
 * Two people, each showing two hands: person A on the left of the image,
 * person B on the right. B makes a guitar string first (from 200 ms); then
 * both stand still with open hands.
 */
export function twoPeopleScenario(totalMs = 6000, dt = 33): LandmarkFrame[] {
  const frames: LandmarkFrame[] = [];
  const L = (x: number, f: Finger | null) => placed(f ? pinching(OPEN_HAND, f) : OPEN_HAND, x, 0.85, 0.6);
  const R = (x: number, f: Finger | null) => placed(f ? pinching(otherHand(), f) : otherHand(), x, 0.85, 0.6);
  for (let t = 0; t < totalMs; t += dt) {
    const bPinch = t >= 200 && t < 800 ? 'index' : null;
    const spread = t < 200 ? 0 : Math.min(0.04, ((t - 200) / 500) * 0.04);
    const frame: LandmarkFrame = { t, hands: [L(0.12, null), R(0.3, null), L(0.66 - spread, bPinch), R(0.84 + spread, bPinch)] };
    // The pose tracker sees both bodies (about 5 results a second), so the hands are split between 2 people.
    if (Math.round(t / dt) % 6 === 0) {
      frame.poses = [
        { wrists: [{ x: 0.12, y: 0.85 }, { x: 0.3, y: 0.85 }], centre: { x: 0.21, y: 0.45 }, box: { x0: 0.02, y0: 0.15, x1: 0.42, y1: 1 }, shoulderWidth: 0.2 },
        { wrists: [{ x: 0.66 - spread, y: 0.85 }, { x: 0.84 + spread, y: 0.85 }], centre: { x: 0.75, y: 0.45 }, box: { x0: 0.56, y0: 0.15, x1: 0.96, y1: 1 }, shoulderWidth: 0.2 },
      ];
    }
    frames.push(frame);
  }
  return frames;
}

/**
 * The hand turned about its vertical axis by `yawDeg` (0 = as recorded, palm
 * to the camera; 90 = side-on; 180 = back to the camera). World landmarks
 * are rotated; image landmarks are re-projected from them (straight-on
 * projection at the hand's own image scale), so both stay consistent.
 */
export function rotated(h: HandFrame, yawDeg: number, aspect = 4 / 3): HandFrame {
  const c = clone(h);
  const a = (yawDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  // Image units per metre, from the least foreshortened rigid bone.
  let scale = 0;
  for (const [i, j] of [[0, 5], [0, 9], [0, 17], [5, 17], [5, 6], [9, 10]] as const) {
    const w = Math.hypot(h.worldLandmarks[i]!.x - h.worldLandmarks[j]!.x, h.worldLandmarks[i]!.y - h.worldLandmarks[j]!.y, h.worldLandmarks[i]!.z - h.worldLandmarks[j]!.z);
    const im = Math.hypot((h.landmarks[i]!.x - h.landmarks[j]!.x) * aspect, h.landmarks[i]!.y - h.landmarks[j]!.y);
    scale = Math.max(scale, im / w);
  }
  c.worldLandmarks = h.worldLandmarks.map((p) => ({ x: p.x * cos - p.z * sin, y: p.y, z: p.x * sin + p.z * cos }));
  const w0 = c.worldLandmarks[LM.WRIST]!;
  const i0 = h.landmarks[LM.WRIST]!;
  c.landmarks = c.worldLandmarks.map((p, i) => ({
    x: i0.x + ((p.x - w0.x) * scale) / aspect,
    y: i0.y + (p.y - w0.y) * scale,
    z: h.landmarks[i]!.z,
  }));
  return c;
}

/** Pushes one landmark's world depth by `dz` metres (learned depth going wrong), image unchanged. */
export function depthError(h: HandFrame, index: number, dz: number): HandFrame {
  const c = clone(h);
  const p = c.worldLandmarks[index]!;
  c.worldLandmarks[index] = { ...p, z: p.z + dz };
  return c;
}

type V = { x: number; y: number; z: number };
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const crossV = (a: V, b: V): V => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (a: V): V => {
  const l = Math.hypot(a.x, a.y, a.z) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};
/** Rodrigues: p rotated about the axis `k` (unit) through `o` by `a` radians. */
function rotateAbout(p: V, o: V, k: V, a: number): V {
  const v = sub(p, o);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const kv = crossV(k, v);
  const d = k.x * v.x + k.y * v.y + k.z * v.z;
  return add(o, { x: v.x * c + kv.x * s + k.x * d * (1 - c), y: v.y * c + kv.y * s + k.y * d * (1 - c), z: v.z * c + kv.z * s + k.z * d * (1 - c) });
}

/**
 * Fingers folded towards the palm by `deg` at the knuckle, middle and end
 * joints (in world landmarks; image landmarks follow at the hand's own image
 * scale). [70, 90, 60] is a closed finger; [25, 35, 20] a relaxed one.
 */
export function folded(h: HandFrame, fingers: Finger[], deg: [number, number, number] = [70, 90, 60], aspect = 4 / 3): HandFrame {
  const c = clone(h);
  const w = c.worldLandmarks;
  const palmN = unit(crossV(sub(w[LM.INDEX_MCP]!, w[LM.WRIST]!), sub(w[LM.PINKY_MCP]!, w[LM.WRIST]!)));
  for (const f of fingers) {
    const mcp = TIP[f] - 3;
    for (let j = 0; j < 3; j++) {
      const o = w[mcp + j]!;
      const dir = unit(sub(w[mcp + j + 1]!, o));
      let k = unit(crossV(dir, palmN));
      const a = (deg[j]! * Math.PI) / 180;
      // Fold towards the camera side the palm faces (smaller z): pick the axis sign that does that.
      const test = rotateAbout(w[TIP[f]]!, o, k, 0.1);
      if (test.z > w[TIP[f]]!.z) k = { x: -k.x, y: -k.y, z: -k.z };
      for (let i = mcp + j + 1; i <= TIP[f]; i++) w[i] = rotateAbout(w[i]!, o, k, a);
    }
  }
  // Image units per metre, from the palm.
  const im = (i: number, j: number) => Math.hypot((h.landmarks[i]!.x - h.landmarks[j]!.x) * aspect, h.landmarks[i]!.y - h.landmarks[j]!.y);
  const wl = (i: number, j: number) => Math.hypot(h.worldLandmarks[i]!.x - h.worldLandmarks[j]!.x, h.worldLandmarks[i]!.y - h.worldLandmarks[j]!.y, h.worldLandmarks[i]!.z - h.worldLandmarks[j]!.z);
  const scale = Math.max(im(0, 5) / wl(0, 5), im(0, 9) / wl(0, 9), im(5, 17) / wl(5, 17));
  c.landmarks = c.landmarks.map((p, i) => {
    const d = sub(w[i]!, h.worldLandmarks[i]!);
    return { x: p.x + (d.x * scale) / aspect, y: p.y + d.y * scale, z: p.z };
  });
  return c;
}

/** Pointing: index straight, middle, ring and pinky closed (`relaxed`: only half bent), thumb resting on the middle finger. */
export function pointingHand(h: HandFrame = OPEN_HAND, relaxed = false): HandFrame {
  const p = folded(h, ['middle', 'ring', 'pinky'], relaxed ? [30, 40, 25] : [70, 90, 60]);
  // Thumb tip onto the curled middle finger's middle joint (as in a natural point), away from every fingertip.
  const mid = LM.MIDDLE_MCP + 1;
  p.worldLandmarks[LM.THUMB_TIP] = { ...p.worldLandmarks[mid]! };
  p.landmarks[LM.THUMB_TIP] = { ...p.landmarks[mid]! };
  return p;
}
