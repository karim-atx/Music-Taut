/**
 * Sound tests for the string DSP, run in Node on the same code the
 * AudioWorklet runs. The browser test (tests/e2e/strings.spec.ts) repeats the
 * pitch and loudness checks through a real OfflineAudioContext.
 */
import { describe, expect, it } from 'vitest';
import { centsOff, measureFrequency, peak } from '../../src/audio/analysis';
import { KsVoice, MAX_VOICES, Mixer, allpassFor, allpassPhaseDelay } from '../../src/audio/dsp';
import { VOICING } from '../../src/audio/voicing';
import { INSTRUMENTS } from '../../src/model/instruments';
import { midiToHz, noteWindow } from '../../src/model/pitch';

const SR = 48000;

function renderVoice(inst: keyof typeof VOICING, hz: number, seconds: number, strength = 0.7): Float32Array {
  const v = new KsVoice({ freq: hz, strength, position: 0.3, direction: 1, pan: 0, voicing: VOICING[inst] }, SR);
  const n = Math.round(SR * seconds);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  v.render(L, R, 0, n);
  return L;
}

describe('string tuning', () => {
  it('the fractional-delay allpass gives the delay asked for', () => {
    const w = (2 * Math.PI * 440) / SR;
    for (const d of [0.3, 0.7, 1.2]) expect(allpassPhaseDelay(allpassFor(d, w), w)).toBeCloseTo(d, 3);
  });

  // Lowest and highest note of every instrument's window: within 5 cents (PLAN.md asks for 5).
  const cases = INSTRUMENTS.flatMap((i) => {
    const w = noteWindow(i.id);
    return [[i.id, w[0]!] as const, [i.id, w[w.length - 1]!] as const];
  });
  it.each(cases)('%s MIDI %i is within 5 cents', (inst, midi) => {
    const hz = midiToHz(midi);
    const x = renderVoice(inst, hz, 0.6).slice(Math.round(SR * 0.05));
    const cents = centsOff(measureFrequency(x, SR, hz), hz);
    expect(Math.abs(cents)).toBeLessThan(5);
  });
});

describe('dynamics', () => {
  it('a harder pluck is louder and brighter', () => {
    const soft = renderVoice('guitar', 196, 0.3, 0.15);
    const hard = renderVoice('guitar', 196, 0.3, 1);
    expect(peak(hard, hard)).toBeGreaterThan(peak(soft, soft) * 2);
    // Brightness: share of energy in sample-to-sample differences (high frequencies).
    const bright = (x: Float32Array) => {
      let d = 0;
      let e = 0;
      for (let i = 1; i < x.length; i++) {
        d += (x[i]! - x[i - 1]!) ** 2;
        e += x[i]! ** 2;
      }
      return d / e;
    };
    expect(bright(hard)).toBeGreaterThan(bright(soft));
  });

  it('notes decay: violin dies faster than harp', () => {
    const level = (x: Float32Array, from: number) => peak(x.subarray(Math.round(SR * from), Math.round(SR * (from + 0.1))), x.subarray(0, 0));
    const violin = renderVoice('violin', 392, 1.2);
    const harp = renderVoice('harp', 392, 1.2);
    expect(level(violin, 1) / level(violin, 0.05)).toBeLessThan(level(harp, 1) / level(harp, 0.05));
  });
});

describe('mixer', () => {
  it(`caps at ${MAX_VOICES} voices and 40 hard plucks at once never go over −1 dBFS`, () => {
    const m = new Mixer(SR);
    m.master = 1; // worst case: no master trim
    for (let i = 0; i < 40; i++) {
      const inst = INSTRUMENTS[i % INSTRUMENTS.length]!;
      m.pluck({ freq: midiToHz(noteWindow(inst.id)[i % 3]!), strength: 1, position: 0.5, direction: 1, pan: 0, voicing: VOICING[inst.id], seed: i + 1 });
    }
    expect(m.active).toBe(MAX_VOICES);
    let max = 0;
    const L = new Float32Array(128);
    const R = new Float32Array(128);
    for (let b = 0; b < (SR * 0.5) / 128; b++) {
      m.render(L, R);
      max = Math.max(max, peak(L, R));
    }
    expect(20 * Math.log10(max)).toBeLessThanOrEqual(-1 + 1e-3);
    expect(max).toBeGreaterThan(0.3); // still loud, not silenced
  });

  it('stop fades a string out without a click', () => {
    const m = new Mixer(SR);
    m.pluck({ freq: 220, strength: 1, position: 0.3, direction: 1, pan: 0, voicing: VOICING.guitar, stringId: 4 });
    const L = new Float32Array(128);
    const R = new Float32Array(128);
    for (let b = 0; b < 20; b++) m.render(L, R);
    m.stop(150, 4);
    let prev = L[127]!;
    let maxStep = 0;
    for (let b = 0; b < (SR * 0.2) / 128; b++) {
      m.render(L, R);
      for (const s of L) {
        maxStep = Math.max(maxStep, Math.abs(s - prev));
        prev = s;
      }
    }
    expect(m.active).toBe(0);
    expect(Math.abs(prev)).toBeLessThan(1e-4);
    expect(maxStep).toBeLessThan(0.2);
  });
});
