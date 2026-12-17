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
  'stretch',
  'flick',
  'fist-palm',
  'hand-leaves',
];

const dir = new URL('../fixtures/recordings/', import.meta.url);
const load = (name: string) => parseRecording(JSON.parse(readFileSync(new URL(`${name}.json`, dir), 'utf8')));

describe('recorded hand fixtures', () => {
  it('has all 12 recordings and nothing else', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
    expect(files.sort()).toEqual([...EXPECTED].sort());
  });

  it('were recorded in the listed order', () => {
    const times = EXPECTED.map((n) => Date.parse(load(n).recordedAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it.each(EXPECTED)('%s is a valid, mirrored 1280×720 recording with hands in it', (name) => {
    const rec = load(name);
    expect(rec.source).toMatchObject({ width: 1280, height: 720, mirrored: true });
    expect(rec.frames.length).toBeGreaterThan(30);
    const withHands = rec.frames.filter((f) => f.hands.length > 0);
    // Some recordings start before the hands are up, so only require a good number of frames with hands.
    expect(withHands.length).toBeGreaterThanOrEqual(30);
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
