/** The seven playing styles: which notes, when, how loud, and that a drone can always be stopped. */
import { describe, expect, it } from 'vitest';
import { centsOff, loudest, loudness, measureFrequency, peak } from '../../src/audio/analysis';
import { MAX_VOICES } from '../../src/audio/mixer';
import { DRONE, Player } from '../../src/audio/player';
import { TREMOLO, chordNotes, styleNotes } from '../../src/audio/playStyles';
import type { NoteMessage } from '../../src/audio/protocol';
import { VOICING } from '../../src/audio/voicing';
import { INSTRUMENTS, type InstrumentId } from '../../src/model/instruments';
import { SCALES, midiToHz, noteWindow } from '../../src/model/pitch';
import { STYLES, type StyleId } from '../../src/model/styles';

const SR = 48000;
const flick = (instrument: InstrumentId, midi: number, style: StyleId, over: Partial<NoteMessage> = {}): NoteMessage => ({
  type: 'pluck', instrument, freq: midiToHz(midi), midi, style, strength: 0.6, position: 0.3, direction: 1, pan: 0, stringId: 1, ...over,
});

/** Runs the player for a while in the worklet's 128-sample blocks. */
function run(p: Player, seconds: number): [Float32Array, Float32Array] {
  const blocks = Math.round((seconds * SR) / 128);
  const L = new Float32Array(blocks * 128);
  const R = new Float32Array(blocks * 128);
  for (let b = 0; b < blocks; b++) p.render(L.subarray(b * 128, (b + 1) * 128), R.subarray(b * 128, (b + 1) * 128));
  return [L, R];
}

function play(m: NoteMessage, seconds: number, master = 0.4): [Float32Array, Float32Array] {
  const p = new Player(SR);
  p.mixer.master = master;
  p.handle(m);
  return run(p, seconds);
}

/** Largest jump between two samples in a row. */
function maxStep(x: Float32Array, from = 0): number {
  let m = 0;
  for (let i = Math.max(1, from); i < x.length; i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
}

describe('chord notes', () => {
  it.each(INSTRUMENTS.map((i) => i.id))('%s: three different notes of the scale, in range, with the string\'s own note, no clash', (id) => {
    const [lo, hi] = INSTRUMENTS.find((i) => i.id === id)!.range;
    for (const midi of noteWindow(id)) {
      const c = chordNotes(midi, id);
      expect(new Set(c).size).toBe(3);
      expect(c).toContain(midi);
      for (const n of c) {
        expect(n).toBeGreaterThanOrEqual(lo);
        expect(n).toBeLessThanOrEqual(hi);
        expect(SCALES.pentatonic).toContain(n % 12);
      }
      // No seconds, sevenths or tritones between any two notes.
      for (const [a, b] of [[0, 1], [1, 2], [0, 2]] as const) expect([1, 2, 6, 10, 11]).not.toContain((c[b] - c[a]) % 12);
    }
  });

  it('in minor every chord stays in the minor scale, without clashes', () => {
    for (const midi of noteWindow('harp', { scale: 'minor', octave: 0 })) {
      const c = chordNotes(midi, 'harp', 'minor');
      expect(c).toContain(midi);
      for (const n of c) expect(SCALES.minor).toContain(n % 12);
      for (const [a, b] of [[0, 1], [1, 2]] as const) expect([1, 2, 6]).not.toContain((c[b] - c[a]) % 12);
    }
  });

  it('works for notes outside the pentatonic scale and at the very top of the range', () => {
    expect(chordNotes(61, 'guitar')).toEqual([61, 68, 73]);
    expect(chordNotes(76, 'guitar')).toEqual([67, 72, 76]);
  });
});

describe('style notes', () => {
  const base = { midi: 60, instrument: 'guitar' as const, direction: 1, strength: 0.6 };
  const gaps = (at: number[]) => at.slice(1).map((t, i) => 1000 * (t - at[i]!));

  it('arpeggio and chord: three notes, in the order of the flick, with the plan\'s gaps at any strength', () => {
    for (const [style, min, max] of [['arpeggio', 90, 120], ['chord', 10, 25]] as const) {
      for (const strength of [0.05, 0.5, 1]) {
        const up = styleNotes(style, { ...base, strength });
        const down = styleNotes(style, { ...base, strength, direction: -1 });
        expect(up.map((n) => n.midi)).toEqual([60, 64, 67]);
        expect(down.map((n) => n.midi)).toEqual([67, 64, 60]);
        for (const g of gaps(up.map((n) => n.at))) {
          expect(g).toBeGreaterThanOrEqual(min - 1e-6);
          expect(g).toBeLessThanOrEqual(max + 1e-6);
        }
      }
    }
  });

  it('tremolo: 12 to 16 strokes a second for about 1.5 s, fading, back and forth', () => {
    const t = styleNotes('tremolo', base);
    expect(t.length / TREMOLO.seconds).toBeGreaterThanOrEqual(12);
    expect(t.length / TREMOLO.seconds).toBeLessThanOrEqual(16);
    for (const g of gaps(t.map((n) => n.at))) {
      expect(g).toBeGreaterThan(1000 / 16);
      expect(g).toBeLessThan(1000 / 12);
    }
    expect(t[t.length - 1]!.level).toBeLessThan(0.1);
    expect(t[1]!.direction).toBe(-1);
  });

  it('harmonic is an octave up; double is an octave apart, about 3 cents detuned', () => {
    expect(styleNotes('harmonic', base).map((n) => [n.midi, n.voice])).toEqual([[72, 'pure']]);
    const [a, b] = styleNotes('double', base).map((n) => n.midi) as [number, number];
    expect(b - a).toBeCloseTo(12.03, 6);
    // At the top of the range the second string is the octave below.
    expect(styleNotes('double', { ...base, midi: 70 }).map((n) => n.midi)).toEqual([58, 70.03]);
  });
});

describe('styles, rendered', () => {
  const cases = INSTRUMENTS.flatMap((i) => STYLES.map((s) => [i.id, s.id] as const));

  it.each(cases)('%s %s: in tune, about as loud as Single, no clicks, silent at the end', (id, style) => {
    const midi = noteWindow(id)[5]!;
    const own = style === 'harmonic' ? midi + 12 : midi;
    const [L, R] = play(flick(id, midi, style), 2);
    for (const x of L) if (!Number.isFinite(x)) throw new Error('not a number');
    // The string's own note. Not the tremolo: each stroke starts afresh every 70 ms, too short to measure cents; it is
    // the same voice and note as Single.
    if (style !== 'tremolo') {
      const x = L.slice(Math.round(SR * 0.05), Math.round(SR * 0.85));
      expect(Math.abs(centsOff(measureFrequency(x, SR, midiToHz(own)), midiToHz(own)))).toBeLessThan(5);
    }
    const db = loudness(L, SR) - loudness(play(flick(id, midi, 'single'), 2)[0], SR);
    expect(db).toBeGreaterThan(style === 'drone' ? -10 : -4);
    expect(db).toBeLessThan(4);
    expect(peak(L, R)).toBeLessThan(0.7);

    // Stopped: a fade without a jump, then nothing at all.
    const p = new Player(SR);
    p.mixer.master = 0.4;
    p.handle(flick(id, midi, style));
    const [a] = run(p, 0.5);
    p.handle({ type: 'stop', fadeMs: 150, stringId: 1 });
    const [b] = run(p, 2.5);
    expect(Math.abs(b[0]! - a[a.length - 1]!)).toBeLessThanOrEqual(maxStep(a) + 1e-6);
    expect(p.mixer.pending).toBe(0);
    expect(p.mixer.active).toBe(0);
    // Only the room's last breath is left after half a second, and nothing after two.
    expect(peak(b.subarray(Math.round(SR * 0.5)))).toBeLessThan(0.004);
    expect(peak(b.subarray(Math.round(SR * 2)))).toBeLessThan(1e-4);
  });

  it('notes start on their exact sample, also in the middle of a block', () => {
    const p = new Player(SR);
    p.mixer.pluck({ freq: 220, strength: 1, position: 0.3, direction: 1, pan: 0, voicing: VOICING.guitar }, 1001 / SR);
    const [L] = run(p, 0.05);
    const first = L.findIndex((v) => v !== 0);
    // The limiter looks 1 ms (48 samples) ahead.
    expect(first).toBeGreaterThanOrEqual(1001 + 48);
    expect(first).toBeLessThan(1005 + 48);
  });

  it('a new flick replaces the string\'s notes to come; other strings go on', () => {
    const p = new Player(SR);
    p.handle(flick('guitar', 60, 'tremolo'));
    p.handle(flick('harp', 60, 'arpeggio', { stringId: 2 }));
    expect(p.mixer.pending).toBe(20 + 2);
    p.handle(flick('guitar', 60, 'arpeggio'));
    expect(p.mixer.pending).toBe(2 + 2);
    p.handle({ type: 'stop', fadeMs: 100, stringId: 2 });
    expect(p.mixer.pending).toBe(2);
    p.handle({ type: 'stop', fadeMs: 100 });
    expect(p.mixer.pending).toBe(0);
  });

  it('six chord strings, played hard and over again, stay under −1 dBFS at full volume and within the voice cap', () => {
    const p = new Player(SR);
    p.mixer.master = 1;
    let top = 0;
    for (let round = 0; round < 6; round++) {
      INSTRUMENTS.forEach((i, k) => p.handle(flick(i.id, noteWindow(i.id)[k]!, 'chord', { strength: 1, stringId: k + 1 })));
      top = Math.max(top, peak(...run(p, 0.25)));
      expect(p.mixer.active).toBeLessThanOrEqual(MAX_VOICES);
    }
    expect(20 * Math.log10(top)).toBeLessThanOrEqual(-1 + 1e-3);
  });
});

describe('drone', () => {
  const drone = (stringId = 1) => flick('sitar', 60, 'drone', { stringId });

  it('keeps sounding, softly and steadily, until stopped', () => {
    const p = new Player(SR);
    p.handle(drone());
    run(p, 3);
    const early = loudest(...run(p, 1), SR);
    run(p, 20);
    const late = loudest(...run(p, 1), SR);
    expect(p.droning()).toEqual([1]);
    expect(Math.abs(20 * Math.log10(late / early))).toBeLessThan(3);
  });

  it('a second flick stops it; a third starts it again', () => {
    const p = new Player(SR);
    p.handle(drone());
    run(p, 2);
    p.handle(drone());
    expect(p.droning()).toEqual([]);
    run(p, 2.5);
    expect(peak(...run(p, 0.1))).toBeLessThan(1e-4);
    p.handle(drone());
    expect(p.droning()).toEqual([1]);
  });

  it('the hand swinging back at once does not stop it, nor start it again', () => {
    const p = new Player(SR);
    p.handle(drone());
    run(p, 0.3);
    p.handle(drone());
    expect(p.droning()).toEqual([1]);
    run(p, 1);
    p.handle(drone());
    run(p, 0.3);
    p.handle(drone());
    expect(p.droning()).toEqual([]);
    run(p, DRONE.settle);
    p.handle(drone());
    expect(p.droning()).toEqual([1]);
  });

  it('never two on one string, and any stop, another style or a missing string ends or avoids it', () => {
    const p = new Player(SR);
    for (let i = 0; i < 9; i++) {
      p.handle(drone(1 + (i % 3)));
      run(p, 0.05);
    }
    expect([...p.droning()].sort()).toEqual([1, 2, 3]);
    p.handle({ type: 'stop', fadeMs: 100, stringId: 2 });
    expect([...p.droning()].sort()).toEqual([1, 3]);
    p.handle(flick('sitar', 60, 'single', { stringId: 1 }));
    expect(p.droning()).toEqual([3]);
    p.handle({ type: 'stop', fadeMs: 100 });
    expect(p.droning()).toEqual([]);
    const { stringId: _, ...noString } = drone();
    p.handle(noString);
    expect(p.mixer.sustained('drone')).toEqual([]);
    run(p, 6);
    expect(p.mixer.active).toBe(0);
  });

  it('is not the note dropped when all voices are busy', () => {
    const p = new Player(SR);
    p.handle(drone(99));
    run(p, 0.5);
    for (let i = 0; i < 50; i++) p.handle(flick('harp', 60, 'single', { stringId: i }));
    expect(p.droning()).toEqual([99]);
    expect(p.mixer.active).toBe(MAX_VOICES);
  });
});
