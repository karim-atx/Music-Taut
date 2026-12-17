import { describe, expect, it } from 'vitest';
import { AdaptiveResolution } from '../../src/camera/adaptiveResolution';

describe('AdaptiveResolution', () => {
  it('steps down once when detection stays slower than 30 ms for 3 s', () => {
    const a = new AdaptiveResolution();
    const fired: number[] = [];
    for (let t = 0; t <= 5000; t += 33) if (a.add(45, t)) fired.push(t);
    expect(fired).toHaveLength(1);
    expect(fired[0]).toBeGreaterThanOrEqual(3000);
    expect(a.steppedDown).toBe(true);
  });

  it('does not step down when detection is fast, or slow only briefly', () => {
    const a = new AdaptiveResolution();
    for (let t = 0; t <= 10_000; t += 33) {
      const slow = t > 2000 && t < 3500; // 1.5 s slow spell
      expect(a.add(slow ? 60 : 15, t)).toBe(false);
    }
    expect(a.steppedDown).toBe(false);
  });
});
