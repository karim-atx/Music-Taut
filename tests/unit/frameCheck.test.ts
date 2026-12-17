import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseRecording } from '../../src/dev/recordingFormat';
import { BONES, FrameChecker, boneLengths, palmLengthPx, suspectBones } from '../../src/tracking/frameCheck';
import { LM, type HandFrame } from '../../src/tracking/types';

const load = (name: string) =>
  parseRecording(JSON.parse(readFileSync(new URL(`../fixtures/recordings/${name}.json`, import.meta.url), 'utf8')));
const hand: HandFrame = load('stretch').frames.find((f) => f.hands.length === 2)!.hands[0]!;
const size = { width: 1280, height: 720 };
const checker = () => new FrameChecker(() => size);

/** Stretches the bones listed (by scaling the far end away from the near end) in world coordinates. */
function stretchBones(h: HandFrame, count: number, factor: number): HandFrame {
  const world = h.worldLandmarks.map((p) => ({ ...p }));
  // Finger tips' last bones: moving only the tip changes only that bone.
  const tipBones = BONES.filter(([, b]) => [LM.THUMB_TIP, LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP].includes(b as never));
  for (const [a, b] of tipBones.slice(0, count)) {
    const pa = world[a]!;
    const pb = world[b]!;
    world[b] = { x: pa.x + (pb.x - pa.x) * factor, y: pa.y + (pb.y - pa.y) * factor, z: pa.z + (pb.z - pa.z) * factor };
  }
  return { ...h, worldLandmarks: world };
}

function moved(h: HandFrame, dx: number): HandFrame {
  return { ...h, landmarks: h.landmarks.map((p) => ({ ...p, x: p.x + dx })) };
}

function warm(c: FrameChecker, h = hand, n = 5, step = 33): number {
  for (let i = 0; i < n; i++) expect(c.check(h, i * step).ok).toBe(true);
  return n * step;
}

describe('bad-frame rejection: bone lengths', () => {
  it('measures every bone of the hand', () => {
    expect(boneLengths(hand)).toHaveLength(BONES.length);
    expect(boneLengths(hand).every((l) => l > 0)).toBe(true);
  });

  it('accepts the same hand again and again', () => {
    const c = checker();
    for (let i = 0; i < 20; i++) expect(c.check(hand, i * 33).ok).toBe(true);
  });

  it('rejects a frame where 5 bones change by more than 30%', () => {
    const c = checker();
    const t = warm(c);
    expect(c.check(stretchBones(hand, 5, 1.5), t)).toEqual({ ok: false, reason: 'bones' });
  });

  it('accepts a frame where only a few bones change (fingers hidden in a fist are guessed)', () => {
    const c = checker();
    const t = warm(c);
    expect(c.check(stretchBones(hand, 3, 1.5), t).ok).toBe(true);
  });

  it('accepts bones that change by less than 30%', () => {
    const c = checker();
    const t = warm(c);
    expect(c.check(stretchBones(hand, 5, 1.2), t).ok).toBe(true);
  });

  it('does not judge a new hand before learning its bone lengths', () => {
    const c = checker();
    expect(c.check(stretchBones(hand, 5, 2), 0).ok).toBe(true);
  });

  it('starts over after 3 bad frames in a row, so a hand is never hidden for long', () => {
    const c = checker();
    let t = warm(c);
    const odd = stretchBones(hand, 5, 1.6);
    expect(c.check(odd, (t += 33)).ok).toBe(false);
    expect(c.check(odd, (t += 33)).ok).toBe(false);
    expect(c.check(odd, (t += 33)).ok).toBe(true);
    expect(c.check(odd, (t += 33)).ok).toBe(true);
  });
});

describe('bad-frame rejection: jumps', () => {
  const palm = palmLengthPx(hand, size.width, size.height);

  it('the test hand has a sensible palm length', () => {
    expect(palm).toBeGreaterThan(20);
  });

  it('rejects a landmark jumping more than 1.5 palm lengths in one 30 fps frame', () => {
    const c = checker();
    const t = warm(c);
    expect(c.check(moved(hand, (palm * 1.7) / size.width), t)).toEqual({ ok: false, reason: 'jump' });
  });

  it('accepts a move of 1.3 palm lengths in one 30 fps frame', () => {
    const c = checker();
    const t = warm(c);
    expect(c.check(moved(hand, (palm * 1.3) / size.width), t).ok).toBe(true);
  });

  it('allows proportionally more movement between slower frames (a real flick at 8 fps)', () => {
    const c = checker();
    const t = warm(c, hand, 5, 125);
    // 125 ms is ~3.75 frames at 30 fps, so up to ~5.6 palm lengths is fine.
    expect(c.check(moved(hand, (palm * 4) / size.width), t).ok).toBe(true);
  });
});

/** The whole hand scaled about the wrist in world coordinates (MediaPipe misjudging its size). */
function scaledWorld(h: HandFrame, k: number): HandFrame {
  const w = h.worldLandmarks[LM.WRIST]!;
  return { ...h, worldLandmarks: h.worldLandmarks.map((p) => ({ x: w.x + (p.x - w.x) * k, y: w.y + (p.y - w.y) * k, z: w.z + (p.z - w.z) * k })) };
}

describe('bad-frame rejection while the hand moves fast (motion blur)', () => {
  const fast = { fast: true };

  it('accepts a hand whose bones all shrink together by 35% while fast (a misjudged size), not while still', () => {
    const shrunk = scaledWorld(hand, 0.65);
    const still = checker();
    expect(still.check(shrunk, warm(still)).ok).toBe(false);
    const moving = checker();
    expect(moving.check(shrunk, warm(moving), fast).ok).toBe(true);
    // Grown by 40% too.
    const grown = checker();
    expect(grown.check(scaledWorld(hand, 1.4), warm(grown), fast).ok).toBe(true);
  });

  it('allows a little more distortion while fast: 5 bones off by 35% after the overall scale', () => {
    const odd = scaledWorld(stretchBones(hand, 5, 1.35), 0.68);
    const still = checker();
    expect(still.check(odd, warm(still)).ok).toBe(false);
    const moving = checker();
    expect(moving.check(odd, warm(moving), fast).ok).toBe(true);
  });

  it('still rejects broken frames while fast', () => {
    // Five bones off by 50% (more than the 40% allowed).
    const c1 = checker();
    expect(c1.check(stretchBones(hand, 5, 1.5), warm(c1), fast)).toEqual({ ok: false, reason: 'bones' });
    // A blurred, shrunk hand with one fingertip bone 2.5 times its length (a plainly broken finger).
    const c2 = checker();
    expect(c2.check(scaledWorld(stretchBones(hand, 1, 2.5), 0.65), warm(c2), fast)).toEqual({ ok: false, reason: 'bones' });
    // The whole hand twice its size.
    const c3 = checker();
    expect(c3.check(scaledWorld(hand, 2), warm(c3), fast)).toEqual({ ok: false, reason: 'bones' });
    // And the jump check is the same.
    const palm = palmLengthPx(hand, size.width, size.height);
    const c4 = checker();
    expect(c4.check(moved(hand, (palm * 1.7) / size.width), warm(c4), fast)).toEqual({ ok: false, reason: 'jump' });
  });

  it('never rejects a frame while fast that the usual check accepts', () => {
    // One fingertip bone 2.5 times its length but the rest fine: the usual check lets it through (1 bone of 5), and so does the fast one.
    const c = checker();
    expect(c.check(stretchBones(hand, 1, 2.5), warm(c)).ok).toBe(true);
    const f = checker();
    expect(f.check(stretchBones(hand, 1, 2.5), warm(f), fast).ok).toBe(true);
  });

  it('suspectBones: counts bones beyond the margin; while fast, after dividing out the overall scale', () => {
    const avg = boneLengths(hand);
    expect(suspectBones(boneLengths(hand), avg, false)).toBe(0);
    expect(suspectBones(boneLengths(scaledWorld(hand, 0.65)), avg, false)).toBe(BONES.length);
    expect(suspectBones(boneLengths(scaledWorld(hand, 0.65)), avg, true)).toBe(0);
    expect(suspectBones(boneLengths(stretchBones(hand, 2, 1.5)), avg, true)).toBe(2);
    expect(suspectBones(boneLengths(stretchBones(hand, 1, 2.5)), avg, true)).toBe(Infinity);
  });
});
