import { describe, expect, it } from 'vitest';
import { INSTRUMENTS, instrumentForPair, instrumentForSingleFinger } from '../../src/model/instruments';
import { PITCH, PitchTracker, midiToHz, noteName, noteWindow, stepPosition } from '../../src/model/pitch';

describe('instruments', () => {
  it('finger pairs pick the instrument (either order)', () => {
    expect(instrumentForPair('index', 'index')).toBe('guitar');
    expect(instrumentForPair('middle', 'middle')).toBe('violin');
    expect(instrumentForPair('ring', 'ring')).toBe('harp');
    expect(instrumentForPair('pinky', 'pinky')).toBe('oud');
    expect(instrumentForPair('index', 'middle')).toBe('bass');
    expect(instrumentForPair('middle', 'index')).toBe('bass');
    expect(instrumentForPair('index', 'pinky')).toBe('sitar');
    expect(instrumentForPair('pinky', 'index')).toBe('sitar');
    expect(instrumentForPair('ring', 'pinky')).toBeNull();
    expect(instrumentForPair('index', 'ring')).toBeNull();
  });

  it('a single finger previews the same-finger instrument', () => {
    expect(['index', 'middle', 'ring', 'pinky'].map((f) => instrumentForSingleFinger(f as never))).toEqual(['guitar', 'violin', 'harp', 'oud']);
  });

  it('uses the plan colours in dark and light mode', () => {
    const c = Object.fromEntries(INSTRUMENTS.map((i) => [i.id, i.colour]));
    expect(c.guitar).toEqual({ dark: '#FFC24B', light: '#D98A00' });
    expect(c.violin).toEqual({ dark: '#FF4F7B', light: '#E0245E' });
    expect(c.harp).toEqual({ dark: '#5CE1FF', light: '#0094C6' });
    expect(c.oud).toEqual({ dark: '#A98BFF', light: '#6B47DC' });
    expect(c.bass).toEqual({ dark: '#3DF0A0', light: '#00A36A' });
    expect(c.sitar).toEqual({ dark: '#FF7A3D', light: '#E0561A' });
  });
});

describe('length to pitch', () => {
  it('each instrument plays an 11-note pentatonic window of 2 octaves inside its range', () => {
    for (const inst of INSTRUMENTS) {
      const w = noteWindow(inst.id);
      expect(w, inst.id).toHaveLength(11);
      expect(w[10]! - w[0]!).toBe(24);
      expect(w[0]!).toBeGreaterThanOrEqual(inst.range[0]);
      expect(w[10]!).toBeLessThanOrEqual(inst.range[1]);
      for (const m of w) expect([0, 2, 4, 7, 9]).toContain(m % 12);
    }
    expect(noteWindow('guitar').map((m) => noteName(m))).toEqual(['C3', 'D3', 'E3', 'G3', 'A3', 'C4', 'D4', 'E4', 'G4', 'A4', 'C5']);
    expect(noteWindow('bass').map((m) => noteName(m))[0]).toBe('G1');
  });

  it('shortest (1 palm) plays the top note, longest (7 palms) the bottom note, evenly spaced', () => {
    const top = new PitchTracker('guitar');
    expect(noteName(top.update(1))).toBe('C5');
    const bottom = new PitchTracker('guitar');
    expect(noteName(bottom.update(7))).toBe('C3');
    // Beyond the ends: clamped.
    expect(noteName(new PitchTracker('guitar').update(0.3))).toBe('C5');
    expect(noteName(new PitchTracker('guitar').update(12))).toBe('C3');
    // Even steps: 6 palms over 10 steps = 0.6 palms per note.
    expect(noteName(new PitchTracker('guitar').update(1 + 0.6 * 5))).toBe('C4');
    expect(stepPosition(4, 11)).toBeCloseTo(5, 9);
  });

  it('longer is lower', () => {
    const notes = [1, 2, 3, 4, 5, 6, 7].map((l) => new PitchTracker('harp').update(l));
    for (let i = 1; i < notes.length; i++) expect(notes[i]!).toBeLessThan(notes[i - 1]!);
  });

  it('hysteresis: the note changes only 30% of a step past the boundary', () => {
    const step = (PITCH.lMax - PITCH.lMin) / 10;
    const p = new PitchTracker('guitar');
    const at = (k: number) => PITCH.lMin + step * k;
    expect(noteName(p.update(at(5)))).toBe('C4'); // step 5
    // Past the boundary (5.5) but by less than 30%: no change.
    expect(noteName(p.update(at(5.75)))).toBe('C4');
    // Past it by more than 30%: one note lower.
    expect(noteName(p.update(at(5.85)))).toBe('A3');
    // Coming back: stays until 30% past the boundary the other way.
    expect(noteName(p.update(at(5.25)))).toBe('A3');
    expect(noteName(p.update(at(5.15)))).toBe('C4');
  });

  it('a still string with jitter never flickers between notes', () => {
    const step = (PITCH.lMax - PITCH.lMin) / 10;
    const p = new PitchTracker('oud');
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) seen.add(p.update(PITCH.lMin + step * (4.5 + 0.25 * Math.sin(i))));
    expect(seen.size).toBe(1);
  });

  it('names notes with middle C = C4 and A4 = 440 Hz', () => {
    expect(noteName(60)).toBe('C4');
    expect(noteName(61)).toBe('C♯4');
    expect(midiToHz(69)).toBe(440);
  });
});
