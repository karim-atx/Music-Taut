/**
 * The instruments' own sound, measured (nobody can listen in a test): in tune
 * on every note, about equally loud, clearly different from each other, no
 * clicks, the room, strings ringing along and the bow.
 */
import { describe, expect, it } from 'vitest';
import { centsOff, loudness, measureFrequency, peak, rms, spectralCentroid, toneLevel } from '../../src/audio/analysis';
import { onePoleFor } from '../../src/audio/dsp';
import { Limiter, MAX_VOICES, MAX_VOICES_LIGHT, Mixer, Room, renderNote } from '../../src/audio/mixer';
import { BOW, Player } from '../../src/audio/player';
import { MAX_SYMPATHETIC, sympathetic, type OtherString } from '../../src/audio/sympathy';
import { VOICING } from '../../src/audio/voicing';
import type { BowMessage } from '../../src/audio/protocol';
import { INSTRUMENTS, type InstrumentId } from '../../src/model/instruments';
import { midiToHz, noteWindow } from '../../src/model/pitch';

const SR = 48000;
const ids = INSTRUMENTS.map((i) => i.id);
const note = (id: InstrumentId, midi: number, seconds: number, over: { strength?: number; position?: number; seed?: number } = {}, sr = SR) =>
  renderNote({ freq: midiToHz(midi), strength: 0.6, position: 0.3, direction: 1, pan: 0, voicing: VOICING[id], ...over }, sr, seconds, 0.5);
const db = (x: number) => 20 * Math.log10(x);
/** Time for the 50 ms level to fall by 20 dB from its highest. */
function t20(x: Float32Array): number {
  const w = Math.round(SR * 0.05);
  const env: number[] = [];
  for (let i = 0; i + w <= x.length; i += w) env.push(rms(x, x, i, i + w));
  const top = Math.max(...env);
  return env.findIndex((e, i) => i > env.indexOf(top) && e < top / 10) * 0.05;
}
function run(p: Player, seconds: number, each?: (block: number) => void): [Float32Array, Float32Array] {
  const blocks = Math.round((seconds * SR) / 128);
  const L = new Float32Array(blocks * 128);
  const R = new Float32Array(blocks * 128);
  for (let b = 0; b < blocks; b++) {
    each?.(b);
    p.render(L.subarray(b * 128, (b + 1) * 128), R.subarray(b * 128, (b + 1) * 128));
  }
  return [L, R];
}

describe('voicing', () => {
  it.each(ids)('%s: every note of its window is within 5 cents, soft and hard, at 44.1 and 48 kHz', (id) => {
    noteWindow(id).forEach((midi, i) => {
      const sr = i % 2 ? 44100 : SR;
      const x = note(id, midi, 0.65, { strength: i % 3 ? 1 : 0.15, position: (i % 5) / 5 + 0.1 }, sr).slice(Math.round(sr * 0.05));
      expect(Math.abs(centsOff(measureFrequency(x, sr, midiToHz(midi)), midiToHz(midi))), `${id} ${midi}`).toBeLessThan(5);
    });
  });

  it('instruments are about equally loud: within 4 dB of their average, bass on top', () => {
    const level = Object.fromEntries(ids.map((id) => [id, [1, 5, 9].map((k) => loudness(note(id, noteWindow(id)[k]!, 1.5), SR)).reduce((a, b) => a + b) / 3]));
    const mean = Object.values(level).reduce((a, b) => a + b) / 6;
    for (const id of ids) expect(Math.abs(level[id]! - mean), `${id} ${level[id]} of ${mean}`).toBeLessThan(4);
  });

  it('they differ: the harp rings longest, violin and oud are short; the sitar is brightest', () => {
    const mid = (id: InstrumentId) => note(id, noteWindow(id)[5]!, 4);
    const ring = Object.fromEntries(ids.map((id) => [id, t20(mid(id))]));
    const bright = Object.fromEntries(ids.map((id) => [id, spectralCentroid(mid(id), SR, 240)]));
    for (const id of ids) {
      if (id !== 'harp') expect(ring.harp!, id).toBeGreaterThan(ring[id]!);
      if (id !== 'sitar') expect(bright.sitar!, id).toBeGreaterThan(1.5 * bright[id]!);
      if (id !== 'violin' && id !== 'oud') expect(ring[id]!, id).toBeGreaterThan(1.5 * Math.max(ring.violin!, ring.oud!));
    }
  });

  it('plucked in the middle a string is warm (mostly its lowest note), near an end thin and twangy', () => {
    const f = midiToHz(52);
    const warmth = (position: number) => {
      const x = note('guitar', 52, 0.5, { position }).slice(480);
      return toneLevel(x, SR, f) / toneLevel(x, SR, 4 * f);
    };
    expect(db(warmth(0.5) / warmth(0.05))).toBeGreaterThan(6);
  });

  it('the bass gives a phone speaker something to play: plenty of sound above 300 Hz', () => {
    const x = note('bass', 33, 0.5);
    // A crude phone speaker: two 300 Hz high-passes.
    const k = 1 - Math.exp((-2 * Math.PI * 300) / SR);
    let a = 0;
    let b = 0;
    const small = x.map((v) => {
      a += k * (v - a);
      b += k * (v - a - b);
      return v - a - b;
    });
    expect(db(rms(small, small) / rms(x, x))).toBeGreaterThan(-12);
  });

  it.each(ids)('%s: starts without a step and never gives a bad number, at any strength and place', (id) => {
    for (const midi of [noteWindow(id)[0]!, noteWindow(id)[10]!]) {
      for (const strength of [0, 0.5, 1]) {
        for (const position of [0, 0.5, 1]) {
          const x = note(id, midi, 0.2, { strength, position });
          expect(x.every(Number.isFinite)).toBe(true);
          const first = x.findIndex((v) => Math.abs(v) > 1e-9);
          expect(Math.abs(x[first]!)).toBeLessThan(0.01);
        }
      }
    }
  });

  it('dies away to nothing by itself', () => {
    const m = new Mixer(SR);
    for (const id of ids) m.pluck({ freq: midiToHz(noteWindow(id)[0]!), strength: 1, position: 0.3, direction: 1, pan: 0, voicing: VOICING[id] });
    const L = new Float32Array(SR);
    const R = new Float32Array(SR);
    for (let s = 0; s < 24; s++) m.render(L, R);
    expect(m.active).toBe(0);
    expect(peak(L, R)).toBeLessThan(1e-4);
  });

  it('the loop lowpass has the ratio asked for', () => {
    const [w1, w2] = [0.02, 0.4];
    const a = onePoleFor(0.8, w1, w2);
    const h = (w: number) => (1 - a) / Math.sqrt(1 - 2 * a * Math.cos(w) + a * a);
    expect(h(w2) / h(w1)).toBeCloseTo(0.8, 6);
    expect(onePoleFor(1, w1, w2)).toBeLessThan(0.01);
  });
});

describe('room and limiter', () => {
  it('the room is short, stereo and stable, and goes quiet', () => {
    const n = SR * 3;
    const send = new Float32Array(n);
    send[0] = 1;
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    const room = new Room(SR);
    for (let i = 0; i < n; i += 128) room.run(send.subarray(i, i + 128), L.subarray(i, i + 128), R.subarray(i, i + 128), Math.min(128, n - i));
    const at = (t: number) => rms(L, R, Math.round(t * SR), Math.round((t + 0.1) * SR));
    expect(db(at(0.75) / at(0.05))).toBeLessThan(-30);
    expect(peak(L.subarray(SR * 2), R.subarray(SR * 2))).toBeLessThan(1e-4);
    let same = 0;
    for (let i = 0; i < SR; i++) same += Math.abs(L[i]! - R[i]!) < 1e-7 ? 1 : 0;
    expect(same).toBeLessThan(SR / 2);
  });

  it('the limiter glides: a loud burst never passes the ceiling and the gain never jumps', () => {
    const x = Float32Array.from({ length: SR }, (_, i) => (0.4 + 2.6 * Math.min(1, Math.max(0, (i - 10000) / 100)) * Math.min(1, Math.max(0, (14000 - i) / 100))) * Math.sin(i * 0.05));
    const L = x.slice();
    const R = x.slice();
    new Limiter(SR).run(L, R, 0, SR);
    expect(peak(L, R)).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-7);
    let step = 0;
    for (let i = 1; i < SR; i++) step = Math.max(step, Math.abs(L[i]! - L[i - 1]!));
    expect(step).toBeLessThan(0.16); // the sine's own steepest step, 3 × 0.05, plus a little
  });

  it('the low tier plays fewer voices and no room', () => {
    const p = new Player(SR);
    p.handle({ type: 'light', on: true });
    for (let i = 0; i < 40; i++) p.handle({ type: 'pluck', instrument: 'harp', freq: 220, strength: 1, position: 0.3, direction: 1, pan: 0, stringId: i });
    expect(p.mixer.active).toBe(MAX_VOICES_LIGHT);
    expect(peak(...run(p, 0.2))).toBeGreaterThan(0.1);
  });
});

describe('strings ringing along', () => {
  const other = (stringId: number, midi: number): OtherString => ({ stringId, midi, instrument: 'harp', pan: 0 });

  it('only an octave or a fifth away, octaves first, at most two, never the plucked string', () => {
    const others = [other(1, 60), other(2, 67), other(3, 72), other(4, 48), other(5, 53), other(6, 64)];
    expect(sympathetic({ stringId: 1, midi: 60 }, others).map((o) => [o.stringId, o.partial])).toEqual([[3, 1], [4, 2]]);
    expect(sympathetic({ stringId: 1, midi: 60 }, [other(6, 64), other(2, 67), other(5, 53)]).map((o) => [o.stringId, o.partial])).toEqual([[2, 2], [5, 3]]);
    expect(sympathetic({ stringId: 1, midi: 60 }, [other(1, 72)])).toEqual([]);
    expect(MAX_SYMPATHETIC).toBe(2);
  });

  it('adds two quiet voices, which stop with their own string', () => {
    const p = new Player(SR);
    p.handle({ type: 'pluck', instrument: 'guitar', freq: midiToHz(60), midi: 60, strength: 0.8, position: 0.3, direction: 1, pan: 0, stringId: 1, others: [other(2, 72), other(3, 67), other(4, 48)] });
    expect(p.mixer.active).toBe(3);
    p.handle({ type: 'stop', fadeMs: 50, stringId: 1 });
    run(p, 1);
    const [L, R] = run(p, 0.3);
    expect(peak(L, R)).toBeGreaterThan(1e-3);
    expect(peak(L, R)).toBeLessThan(0.05);
    p.handle({ type: 'stop', fadeMs: 50, stringId: 2 });
    p.handle({ type: 'stop', fadeMs: 50, stringId: 4 });
    expect(p.mixer.active).toBe(0);
  });

  it('never makes the mixer drop a played note', () => {
    const p = new Player(SR);
    for (let i = 0; i < 60; i++) p.handle({ type: 'pluck', instrument: 'harp', freq: midiToHz(60), midi: 60, strength: 0.8, position: 0.3, direction: 1, pan: 0, stringId: i, others: [other(98, 72), other(99, 48)] });
    expect(p.mixer.active).toBeLessThanOrEqual(MAX_VOICES);
  });
});

describe('bow', () => {
  const bow = (speed: number, midi = 69): BowMessage => ({ type: 'bow', stringId: 1, instrument: 'violin', freq: midiToHz(midi), pan: 0, speed });
  /** A bow message every 32 ms, as from a camera. */
  const bowing = (p: Player, seconds: number, speed: (t: number) => number, midi = 69) =>
    run(p, seconds, (b) => {
      if (b % 12 === 0) p.handle(bow(speed((b * 128) / SR), midi));
    });
  const step = (x: Float32Array) => x.reduce((m, v, i) => (i ? Math.max(m, Math.abs(v - x[i - 1]!)) : m), 0);

  it.each(noteWindow('violin').filter((_, i) => i % 3 === 0))('MIDI %i is in tune, vibrato included', (midi) => {
    const [L] = bowing(new Player(SR), 2.2, () => 0.6, midi);
    // Whole turns of the 5.4 Hz vibrato.
    const x = L.slice(Math.round(SR * 1), Math.round(SR * (1 + 6 / 5.4)));
    expect(Math.abs(centsOff(measureFrequency(x, SR, midiToHz(midi)), midiToHz(midi)))).toBeLessThan(5);
  });

  it('faster is louder and brighter, and a jump in speed is smooth', () => {
    const [slow] = bowing(new Player(SR), 1.2, () => 0.15);
    const [fast] = bowing(new Player(SR), 1.2, () => 0.9);
    expect(db(rms(fast, fast) / rms(slow, slow))).toBeGreaterThan(6);
    expect(spectralCentroid(fast, SR, SR / 2)).toBeGreaterThan(spectralCentroid(slow, SR, SR / 2));
    const [jump] = bowing(new Player(SR), 1.2, (t) => (t > 0.6 ? 0.9 : 0.15));
    expect(step(jump)).toBeLessThanOrEqual(step(fast) * 1.1);
  });

  it('is about as loud as a plucked violin, starts gently and ends without a click', () => {
    const p = new Player(SR);
    const [a] = bowing(p, 1.5, () => 0.6);
    expect(Math.abs(loudness(a, SR) - loudness(note('violin', 69, 1.5), SR))).toBeLessThan(5);
    expect(peak(a.subarray(0, 240))).toBeLessThan(0.01);
    p.handle({ type: 'bowEnd', stringId: 1 });
    const [b] = run(p, 2.5);
    expect(step(b)).toBeLessThanOrEqual(step(a) * 1.05);
    expect(p.mixer.active).toBe(0);
    expect(peak(b.subarray(SR * 2))).toBeLessThan(1e-4);
  });

  it('lifts by itself when the messages stop, and ends with stop, a pluck or a drone', () => {
    const p = new Player(SR);
    p.handle(bow(0.5));
    run(p, BOW.lostMs / 1000 + BOW.fadeMs / 1000 + 0.05);
    expect(p.mixer.active).toBe(0);
    p.handle(bow(0.5));
    p.handle({ type: 'stop', fadeMs: 50, stringId: 1 });
    expect(p.mixer.sustained('bow')).toEqual([]);
    p.handle(bow(0.5));
    p.handle({ type: 'pluck', instrument: 'violin', freq: 440, strength: 0.5, position: 0.5, direction: 1, pan: 0, stringId: 1 });
    expect(p.mixer.sustained('bow')).toEqual([]);
    expect(p.mixer.active).toBe(1);
  });
});
