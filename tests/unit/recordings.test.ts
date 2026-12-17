import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseRecording } from '../../src/dev/recordingFormat';
import { LANDMARKS_PER_HAND } from '../../src/tracking/types';

// Real hand recordings made with the Phase 0 recorder, in the order they were recorded.
const EXPECTED = [
  'pinch-index',
  'pinch-middle',
  'pinch-ring',
  'pinch-pinky',
  'pinch-index-middle',
  'pinch-2fingers',
  'pinch-3fingers',
  'pinch-4fingers',
  'fist-palm',
  'hand-leaves',
  // Re-recorded on 2026-12-17 (replacing the first takes), plus a close-up take.
  'flick',
  'stretch',
  'close-up',
  // Recorded on 2026-12-17 after the frame-rate fix (640×480, 15–20 fps).
  'still',
  'flick-fast',
];

const dir = new URL('../fixtures/recordings/', import.meta.url);
const load = (name: string) => parseRecording(JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8')));

describe('recorded hand fixtures', () => {
  it('has all 15 recordings and nothing else', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
    expect(files.sort()).toEqual([...EXPECTED].sort());
  });

  it('were recorded in the listed order', () => {
    const times = EXPECTED.map((n) => Date.parse(load(n).recordedAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it.each(EXPECTED)('%s is a valid, mirrored recording with hands in it', (name) => {
    const rec = load(name);
    expect(rec.source.mirrored).toBe(true);
    // The first 13 were made at 1280×720; after the frame-rate fix the laptop camera runs at 640×480.
    expect(`${rec.source.width}x${rec.source.height}`).toBe(['still', 'flick-fast'].includes(name) ? '640x480' : '1280x720');
    expect(rec.frames.length).toBeGreaterThan(30);
    const withHands = rec.frames.filter((f) => f.hands.length > 0);
    // Some recordings start before the hands are up (flick: hands in 20 of 63 frames),
    // so only require a fair number of frames with hands.
    expect(withHands.length).toBeGreaterThanOrEqual(20);
    for (const f of withHands) {
      for (const h of f.hands) {
        expect(h.landmarks).toHaveLength(LANDMARKS_PER_HAND);
        expect(h.worldLandmarks).toHaveLength(LANDMARKS_PER_HAND);
        expect(h.handedness.score).toBeGreaterThan(0);
      }
    }
  });

  it('hand-leaves ends with no hands in view', () => {
    const frames = load('hand-leaves').frames;
    expect(frames.slice(-5).every((f) => f.hands.length === 0)).toBe(true);
  });
});
