import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countDropouts } from '../../src/dev/dropouts';
import { parseRecording } from '../../src/dev/recordingFormat';
import { HandPersistence, canStartGesture, holdsGesture } from '../../src/tracking/coasting';
import type { HandFrame } from '../../src/tracking/types';

const load = (name: string) =>
  parseRecording(JSON.parse(readFileSync(new URL(`../fixtures/recordings/${name}.json`, import.meta.url), 'utf8')));

/** A real hand from the stretch recording. */
const realHand: HandFrame = load('stretch').frames.find((f) => f.hands.length === 2)!.hands[0]!;

/** The real hand shifted by (dx, dy) in normalised image units. */
function shifted(dx: number, dy = 0): HandFrame {
  return { ...realHand, landmarks: realHand.landmarks.map((p) => ({ x: p.x + dx, y: p.y + dy, z: p.z })) };
}

describe('HandPersistence (coasting)', () => {
  it('shows a detected hand as tracked and fully opaque', () => {
    const hp = new HandPersistence();
    const [h] = hp.update([realHand], 0);
    expect(h).toMatchObject({ status: 'tracked', opacity: 1, sinceSeenMs: 0 });
    expect(canStartGesture(h!)).toBe(true);
  });

  it('keeps a lost hand for up to 200 ms, moving along its velocity and fading', () => {
    const hp = new HandPersistence();
    // Moving right at 0.001 units per ms (0.033 per frame at 30 fps).
    hp.update([shifted(0)], 0);
    hp.update([shifted(0.033)], 33);
    const id = hp.update([shifted(0.066)], 66)[0]!.id;

    // Lost from here on.
    const at100 = hp.update([], 100)[0]!;
    expect(at100.id).toBe(id);
    expect(at100.status).toBe('coasting');
    expect(at100.opacity).toBeCloseTo(1 - 34 / 200, 5);
    // Predicted 34 ms further along: x + 0.034.
    expect(at100.hand.landmarks[0]!.x).toBeCloseTo(realHand.landmarks[0]!.x + 0.066 + 0.034, 5);

    const at200 = hp.view(200)[0]!;
    expect(at200.opacity).toBeLessThan(at100.opacity);
    expect(at200.hand.landmarks[0]!.x).toBeGreaterThan(at100.hand.landmarks[0]!.x);

    // Gone after the window.
    expect(hp.view(267)).toEqual([]);
  });

  it('treats a coasting hand as uncertain: no new gestures, but an existing pinch is held', () => {
    const hp = new HandPersistence();
    hp.update([realHand], 0);
    const coasting = hp.update([], 100)[0];
    expect(canStartGesture(coasting!)).toBe(false);
    expect(holdsGesture(coasting)).toBe(true);
    // Really gone: the pinch may be released.
    expect(holdsGesture(hp.view(400)[0])).toBe(false);
  });

  it('picks the same hand back up when it is detected again within the window', () => {
    const hp = new HandPersistence();
    const id = hp.update([realHand], 0)[0]!.id;
    hp.update([], 33);
    hp.update([], 66);
    const back = hp.update([shifted(0.02)], 100)[0]!;
    expect(back).toMatchObject({ id, status: 'tracked', opacity: 1 });
  });

  it('starts a new hand after the window has passed', () => {
    const hp = new HandPersistence();
    const id = hp.update([realHand], 0)[0]!.id;
    hp.update([], 100);
    const later = hp.update([realHand], 400)[0]!;
    expect(later.id).not.toBe(id);
  });

  it('keeps two hands apart by position even when detection order swaps', () => {
    const hp = new HandPersistence();
    const left = shifted(-0.2);
    const right = shifted(0.2);
    const first = hp.update([left, right], 0);
    const swapped = hp.update([right, left], 33);
    const idAt = (hands: typeof first, x: number) =>
      hands.find((h) => Math.abs(h.hand.landmarks[0]!.x - x) < 1e-9)!.id;
    expect(idAt(swapped, left.landmarks[0]!.x)).toBe(idAt(first, left.landmarks[0]!.x));
    expect(idAt(swapped, right.landmarks[0]!.x)).toBe(idAt(first, right.landmarks[0]!.x));
  });
});

describe('dropped-hand frames in the recordings', () => {
  // Recorded at ~7.5 fps (133 ms between frames), so 200 ms of coasting
  // bridges single missing frames, not two in a row.
  it.each([
    ['flick', 7, 5],
    ['stretch', 9, 7],
  ])('%s: %i dropped frames without coasting, %i with 200 ms coasting', (name, before, after) => {
    const frames = load(name).frames;
    expect(countDropouts(frames, 0).droppedFrames).toBe(before);
    expect(countDropouts(frames, 200).droppedFrames).toBe(after);
  });

  it('coasting never adds dropped frames in any recording', () => {
    for (const name of ['pinch-index', 'pinch-middle', 'pinch-ring', 'pinch-pinky', 'fist-palm', 'hand-leaves']) {
      const frames = load(name).frames;
      expect(countDropouts(frames, 200).droppedFrames).toBeLessThanOrEqual(countDropouts(frames, 0).droppedFrames);
    }
  });
});
