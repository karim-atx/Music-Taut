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

  it('the upper harmonics fade first: a kink softens into an arc', () => {
    const v = new Vibration(visibleFrequency(110), 0.6);
    v.strike(0, { strength: 1, position: 0.1, hz: 110, tau: 0.6, tauHigh: 0.1 });
    const plain = new Vibration(visibleFrequency(110), 0.6);
    plain.strike(0, { strength: 1, position: 0.1, hz: 110, tau: 0.6 });
    // After whole visible turns every harmonic is at its peak: compare near-end height with the middle's.
    const t = (8 / v.freq) * 1000;
    const kink = (x: Vibration) => x.offset(0.1, t) / x.offset(0.5, t);
    expect(kink(v)).toBeLessThan(kink(plain));
  });

  it('sample gives the same curve as offset, on the asked line only', () => {
    const v = new Vibration(5, 1);
    v.strike(0, { strength: 1, position: 0.3, line: 1 });
    const out = new Float64Array(49);
    v.sample(70, 1, 48, out);
    for (const i of [0, 7, 24, 48]) expect(out[i]).toBeCloseTo(v.offset(i / 48, 70, 1), 3);
    v.sample(70, 0, 48, out);
    expect(Math.max(...out.map(Math.abs))).toBe(0);
  });

  it('a new stroke takes over from the last one within 40 ms, and a cancelled one never comes', () => {
    const v = new Vibration(5, 1);
    v.strike(0, { strength: 1, position: 0.5 });
    v.strike(500, { strength: 0.2, position: 0.5 });
    expect(v.amplitude(499)).toBeGreaterThan(0.5);
    expect(v.amplitude(541)).toBeLessThan(0.21);
    const w = new Vibration(5, 1);
    w.strike(0, { strength: 1, position: 0.5 });
    w.strike(500, { strength: 0.2, position: 0.5 });
    w.cancel(100);
    expect(w.amplitude(600)).toBeCloseTo(Math.exp(-0.6), 6);
  });

  it('held (a drone, a bow): moves steadily until let go; damp brings everything to rest', () => {
    const v = new Vibration(5, 0.3);
    v.hold(0, 0.3);
    expect(v.amplitude(5000)).toBeCloseTo(0.3, 3);
    expect(v.amplitude(60_000)).toBeCloseTo(0.3, 3);
    v.strike(60_000, { strength: 1, position: 0.5 });
    v.strike(60_300, { strength: 1, position: 0.5 });
    v.damp(60_100, 90);
    expect(v.amplitude(60_500)).toBeLessThan(0.01);
    expect(v.glow(60_500)).toBeLessThan(0.05);
  });

  it('its light never flares more than twice in a second, however fast it is struck', () => {
    for (const gap of [71, 150, 240, 330, 450, 600]) {
      const v = new Vibration(5, 0.25);
      const g: number[] = [];
      for (let t = 0; t < 6000; t += 5) {
        if (t % (gap - (gap % 5)) === 0) v.strike(t, { strength: 0.9, position: 0.5, early: { drop: 1, seconds: 0.1 } });
        g.push(v.glow(t));
      }
      // A flare: up by a tenth or more from the last low point.
      const ups: number[] = [];
      let low = 0;
      let high = 0;
      let rising = false;
      g.forEach((x, i) => {
        if (rising) {
          if (x > high) high = x;
          else if (high - x > 0.1) [rising, low] = [false, x];
        } else if (x < low) low = x;
        else if (x - low > 0.1) {
          rising = true;
          high = x;
          ups.push(i * 5);
        }
      });
      for (const u of ups) expect(ups.filter((x) => x >= u && x < u + 1000).length, `every ${gap} ms`).toBeLessThanOrEqual(2);
      expect(Math.max(...g)).toBeGreaterThan(0.9);
    }
  });
});
