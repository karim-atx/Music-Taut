import { describe, expect, it } from 'vitest';
import { Vibration, harmonicWeights, tauFromT60, visibleFrequency } from '../../src/model/vibration';
import { maxSwing } from '../../src/render/strings';

describe('string vibration (drawing)', () => {
  it('the plucked shape peaks at the pluck point and the ends never move', () => {
    const w = harmonicWeights(0.3);
    const shape = (x: number) => w.reduce((s, a, i) => s + a * Math.sin((i + 1) * Math.PI * x), 0);
    expect(shape(0.3)).toBeGreaterThan(shape(0.6));
    expect(shape(0.3)).toBeGreaterThan(0.85);
    const v = new Vibration(5, 1);
    v.excite(0, 1, 0.3);
    expect(v.offset(0, 100)).toBeCloseTo(0, 9);
    expect(v.offset(1, 100)).toBeCloseTo(0, 9);
  });

  it('amplitude follows flick strength and decays with the sound', () => {
    const v = new Vibration(visibleFrequency(220), tauFromT60(3.5));
    v.excite(0, 0.4, 0.5);
    const strong = new Vibration(visibleFrequency(220), tauFromT60(3.5));
    strong.excite(0, 1, 0.5);
    expect(strong.amplitude(0)).toBeGreaterThan(v.amplitude(0));
    // 60 dB down (1/1000) at the instrument's t60.
    expect(v.amplitude(3500) / v.amplitude(0)).toBeCloseTo(0.001, 4);
  });

  it('a visible wobble rate (a few Hz), lower for lower notes', () => {
    expect(visibleFrequency(110)).toBeCloseTo(4, 9);
    expect(visibleFrequency(880)).toBeGreaterThan(visibleFrequency(110));
    expect(visibleFrequency(880)).toBeLessThan(10);
  });

  it('stop damps it at once; reduced motion swings less', () => {
    const v = new Vibration(5, 1);
    v.excite(0, 1, 0.5);
    v.stop();
    expect(v.amplitude(10)).toBe(0);
    expect(maxSwing(400, true)).toBeLessThan(maxSwing(400, false));
  });
});
