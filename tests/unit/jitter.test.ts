import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fingertipJitter } from '../../src/dev/jitter';
import { parseRecording } from '../../src/dev/recordingFormat';

const load = (name: string) =>
  parseRecording(JSON.parse(readFileSync(new URL(`../fixtures/recordings/${name}.json`, import.meta.url), 'utf8')));

describe('fingertip jitter in the recordings (still moments, palm taken as 90 mm)', () => {
  // Measured with the values in src/tracking/config.ts (tuned: new hands shown after 3 detections, no bad-frame rules).
  // Raw → filtered, in mm RMS.
  it.each([
    ['flick', 28.1, 1.2],
    ['stretch', 6.3, 4.3],
    ['close-up', 1.7, 0.8],
  ])('%s: about %f mm raw, %f mm after rejection and smoothing', (name, raw, filtered) => {
    const rec = load(name);
    const before = fingertipJitter(rec.frames, rec.source, { smooth: false, reject: false });
    const after = fingertipJitter(rec.frames, rec.source, { smooth: true, reject: true });
    expect(before.samples).toBeGreaterThan(10);
    expect(after.samples).toBeGreaterThan(10);
    expect(before.rmsMm!).toBeCloseTo(raw, 0);
    expect(after.rmsMm!).toBeCloseTo(filtered, 0);
    expect(after.rmsMm!).toBeLessThan(before.rmsMm!);
  });

  it('a still hand held close to the camera wobbles under 2 mm after smoothing', () => {
    const rec = load('close-up');
    expect(fingertipJitter(rec.frames, rec.source, { smooth: true, reject: true }).rmsMm!).toBeLessThan(2);
  });

  it('smoothing lowers the jitter in every pinch recording', () => {
    for (const name of ['pinch-index', 'pinch-middle', 'pinch-ring', 'pinch-pinky', 'pinch-index-middle', 'pinch-2fingers', 'pinch-3fingers', 'pinch-4fingers']) {
      const rec = load(name);
      const before = fingertipJitter(rec.frames, rec.source, { smooth: false, reject: false }).rmsMm!;
      const after = fingertipJitter(rec.frames, rec.source, { smooth: true, reject: true }).rmsMm!;
      expect(after, name).toBeLessThan(before);
    }
  });
});
