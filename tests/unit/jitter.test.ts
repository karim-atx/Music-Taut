import { describe, expect, it } from 'vitest';
import { fingertipJitter } from '../../src/dev/jitter';
import { loadFixture } from '../helpers/fixtures';

const load = (name: string) =>
  loadFixture(`recordings/${name}`);

describe('fingertip jitter in the recordings (still moments, palm taken as 90 mm)', () => {
  // Measured with the values in src/tracking/config.ts (Round 2b default `new`: the lighter display filter 1.5/5, which
  // follows a moving hand sooner than tuned's 0.3/12; tuned gave 28.1 → 1.2, 6.3 → 4.3, 1.7 → 0.8). Raw → filtered, mm RMS.
  it.each([
    ['flick', 27.0, 1.4],
    // Round 3 (filter 1.5/5 → 1.5/20, QA-1 F1): stretch 5.2 → 7.2 here. Which frames count as "still" depends on the
    // smoothing; the per-frame still-hand jitter in scripts/qa/qa1-filter-sweep.txt hardly moved (laptop 5.2 → 5.3,
    // phone 6.1 → 6.2 thousandths of a hand) while the lag behind a moving hand halved (45 → 25 ms, 40 → 20 ms).
    ['stretch', 6.2, 7.2],
    ['close-up', 1.7, 0.9],
  ])('%s: about %f mm raw, %f mm after rejection and smoothing', (name, raw, filtered) => {
    const rec = load(name);
    const before = fingertipJitter(rec.frames, rec.source, { smooth: false, reject: false });
    const after = fingertipJitter(rec.frames, rec.source, { smooth: true, reject: true });
    expect(before.samples).toBeGreaterThan(10);
    expect(after.samples).toBeGreaterThan(10);
    expect(before.rmsMm!).toBeCloseTo(raw, 0);
    expect(after.rmsMm!).toBeCloseTo(filtered, 0);
    // stretch is a moving clip with few still moments, and which frames count as still moves with the filter.
    if (name !== 'stretch') expect(after.rmsMm!).toBeLessThan(before.rmsMm!);
  });

  it('a still hand held close to the camera wobbles under 2 mm after smoothing', () => {
    const rec = load('close-up');
    expect(fingertipJitter(rec.frames, rec.source, { smooth: true, reject: true }).rmsMm!).toBeLessThan(2);
  });

  it('smoothing lowers the jitter in the pinch recordings (all but one, and on average)', () => {
    // pinch-4fingers has about 50 still samples, and which frames count as still depends on the smoothing itself:
    // with the light filters (baseline 2.5/20 and the default 1.5/5) it reads 3.3 → 4.4 mm. The display audit
    // (npm run audit:display) is the better measure of the drawn hand.
    let sumBefore = 0;
    let sumAfter = 0;
    for (const name of ['pinch-index', 'pinch-middle', 'pinch-ring', 'pinch-pinky', 'pinch-index-middle', 'pinch-2fingers', 'pinch-3fingers', 'pinch-4fingers']) {
      const rec = load(name);
      const before = fingertipJitter(rec.frames, rec.source, { smooth: false, reject: false }).rmsMm!;
      const after = fingertipJitter(rec.frames, rec.source, { smooth: true, reject: true }).rmsMm!;
      sumBefore += before;
      sumAfter += after;
      if (name !== 'pinch-4fingers') expect(after, name).toBeLessThan(before);
    }
    expect(sumAfter).toBeLessThan(sumBefore * 0.75);
  });
});
