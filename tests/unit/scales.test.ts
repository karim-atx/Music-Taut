/** Scales, quarter tones, chords inside a scale, octave shifts and the volume: right notes, right names, in tune. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { centsOff, measureFrequency, peak } from '../../src/audio/analysis';
import { DEFAULT_VOLUME, volumeGain } from '../../src/audio/engine';
import { Mixer } from '../../src/audio/mixer';
import { Player } from '../../src/audio/player';
import { chordNotes } from '../../src/audio/playStyles';
import { MASTER, VOICING } from '../../src/audio/voicing';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { INSTRUMENTS } from '../../src/model/instruments';
import { midiToHz, noteWindow } from '../../src/model/pitch';
import { DEFAULT_SCALE, SCALE_LIST, inScale, isScaleId, noteName, scaleOf, type ScaleId } from '../../src/model/scales';
import { SoundSettings } from '../../src/ui/soundSettings';

const SR = 48000;
const names = (id: ScaleId, from: number) => scaleOf(id).steps.map((s) => noteName(s < from ? 72 + s : 60 + s, id).replace(/\d+$/, ''));

describe('the scales', () => {
  it('have the right notes and spellings', () => {
    expect(names('pentatonic', 0)).toEqual(['C', 'D', 'E', 'G', 'A']);
    expect(names('major', 0)).toEqual(['C', 'D', 'E', 'F', 'G', 'A', 'B']);
    expect(names('minor', 0)).toEqual(['C', 'D', 'E♭', 'F', 'G', 'A♭', 'B♭']);
    expect(names('minor-pentatonic', 0)).toEqual(['C', 'E♭', 'F', 'G', 'B♭']);
    expect(names('blues', 0)).toEqual(['C', 'E♭', 'F', 'G♭', 'G', 'B♭']);
    expect(names('rast', 0)).toEqual(['C', 'D', 'E½♭', 'F', 'G', 'A', 'B½♭']);
    // D E♭ F♯ G A B♭ C, and D E half flat F G A B♭ C.
    expect(names('hijaz', 0)).toEqual(['C', 'D', 'E♭', 'F♯', 'G', 'A', 'B♭']);
    expect(names('bayati', 0)).toEqual(['C', 'D', 'E½♭', 'F', 'G', 'A', 'B♭']);
    expect(names('chromatic', 0)).toHaveLength(12);
  });

  it('are listed once each, with a name and a short hint, the default first', () => {
    expect(new Set(SCALE_LIST.map((s) => s.id)).size).toBe(SCALE_LIST.length);
    expect(SCALE_LIST[0]!.id).toBe(DEFAULT_SCALE);
    for (const s of SCALE_LIST) {
      expect(s.hint.length).toBeLessThan(50);
      expect([...s.steps]).toEqual([...s.steps].sort((a, b) => a - b));
    }
    expect(isScaleId('rast')).toBe(true);
    expect(isScaleId('nope')).toBe(false);
  });

  it('name quarter tones and their pitch halfway between two keys', () => {
    expect(noteName(63.5)).toBe('E½♭4');
    expect(noteName(59.5)).toBe('C½♭4');
    expect(noteName(60.5)).toBe('C½♯4');
    expect(noteName(70.5)).toBe('B½♭4');
    expect(1200 * Math.log2(midiToHz(63.5) / midiToHz(60))).toBeCloseTo(350, 9);
  });
});

describe('note windows', () => {
  it('every scale, instrument and octave: 2 octaves of notes of the scale, starting and ending on the same one', () => {
    for (const i of INSTRUMENTS) {
      for (const s of SCALE_LIST) {
        const home = noteWindow(i.id, s.id);
        expect(home).toHaveLength(2 * s.steps.length + 1);
        expect(home.every((m) => inScale(m, s.id))).toBe(true);
        expect(home.at(-1)! - home[0]!).toBe(24);
        for (const o of [-1, 0, 1]) {
          const real = Math.max(i.octaves[0], Math.min(i.octaves[1], o));
          expect(noteWindow(i.id, s.id, o)).toEqual(home.map((m) => m + 12 * real));
        }
      }
    }
  });

  it('the lowest and highest note each instrument can reach, and quarter tones, sound within 5 cents', () => {
    const off: string[] = [];
    for (const i of INSTRUMENTS) {
      const all = SCALE_LIST.flatMap((s) => i.octaves.flatMap((o) => noteWindow(i.id, s.id, o))).sort((a, b) => a - b);
      const quarters = all.filter((m) => !Number.isInteger(m));
      // (Every one was checked once when the scales were added; these keep the test short.)
      const notes = new Set([all[0]!, all.at(-1)!, quarters[0]!, quarters[quarters.length >> 1]!, quarters.at(-1)!]);
      for (const midi of notes) {
        const p = new Player(SR);
        p.mixer.withRoom = false;
        p.handle({ type: 'pluck', instrument: i.id, freq: midiToHz(midi), midi, strength: 0.6, position: 0.3, direction: 1, pan: 0, stringId: 1 });
        const L = new Float32Array(128 * 375);
        const R = new Float32Array(L.length);
        for (let b = 0; b < L.length; b += 128) p.render(L.subarray(b, b + 128), R.subarray(b, b + 128));
        const c = centsOff(measureFrequency(L, SR, midiToHz(midi)), midiToHz(midi));
        if (!(Math.abs(c) < 5)) off.push(`${i.id} ${noteName(midi)} ${c.toFixed(1)}`);
      }
    }
    expect(off).toEqual([]);
  }, 60_000);
});

describe('chords', () => {
  it('stay inside the scale, with the string\'s own note and no clash, for every note of every scale', () => {
    for (const i of INSTRUMENTS) {
      for (const s of SCALE_LIST) {
        for (const midi of noteWindow(i.id, s.id)) {
          const c = chordNotes(midi, i.id, s.id);
          expect(new Set(c).size).toBe(3);
          expect(c).toContain(midi);
          for (const n of c) expect(inScale(n, s.id), `${s.id} ${noteName(midi, s.id)}: ${c.map((x) => noteName(x, s.id)).join(' ')}`).toBe(true);
          for (const [a, b] of [[0, 1], [1, 2], [0, 2]] as const) expect([1, 2, 6, 10, 11]).not.toContain((c[b] - c[a]) % 12);
        }
      }
    }
  });

  it('in tune in the worklet too: an arpeggio on E half flat plays B half flat a fifth above', () => {
    const p = new Player(SR);
    p.mixer.withRoom = false;
    const started: number[] = [];
    const pluck = p.mixer.pluck.bind(p.mixer);
    p.mixer.pluck = (q, at) => (started.push(q.freq), pluck(q, at));
    p.handle({ type: 'pluck', instrument: 'oud', freq: midiToHz(51.5), midi: 51.5, scale: 'rast', style: 'arpeggio', strength: 0.6, position: 0.3, direction: 1, pan: 0, stringId: 1 });
    expect(started.map((f) => centsOff(f, midiToHz(51.5)))).toEqual([expect.closeTo(0, 6), expect.closeTo(700, 6), expect.closeTo(1200, 6)]);
  });
});

describe('strings take the scale and octave chosen', () => {
  const make = (p: PlayPipeline, length: number, t: number) => {
    p.act({ type: 'make', a: { x: 0, y: 0 }, b: { x: length * 0.1, y: 0 }, palm: 0.1, instrument: 'oud' }, t);
    return p.engine.board.strings.at(-1)!;
  };

  it('new strings only; re-tuning takes the new scale but keeps the string\'s own octave; undo brings all back', () => {
    const p = new PlayPipeline(() => ({ width: 1280, height: 720 }));
    const s = make(p, 7, 0);
    expect([s.note, s.scale, s.octave]).toEqual([noteWindow('oud')[0], 'pentatonic', 0]);
    p.act({ type: 'scale', scale: 'rast' }, 1);
    p.act({ type: 'octave', instrument: 'oud', octave: 5 }, 1);
    expect(s.note).toBe(noteWindow('oud')[0]);
    const up = make(p, 7, 2);
    expect([up.note, up.scale, up.octave]).toEqual([noteWindow('oud', 'rast')[0]! + 12, 'rast', 1]);
    // The first string, dragged by its end to the 3rd lowest note.
    p.act({ type: 'grab', stringId: s.id, part: 'b', at: s.b }, 3);
    p.act({ type: 'drag', at: { x: 0.1 * (7 - (6 / 14) * 2), y: 0 } }, 4);
    p.act({ type: 'drop' }, 5);
    expect([s.note, s.scale, s.octave]).toEqual([noteWindow('oud', 'rast')[2], 'rast', 0]);
    p.act({ type: 'undo' }, 6);
    expect([s.note, s.scale]).toEqual([noteWindow('oud')[0], 'pentatonic']);
  });
});

describe('sound settings', () => {
  afterEach(() => vi.unstubAllGlobals());
  const store = (init: Record<string, string> = {}) => {
    const m = new Map(Object.entries(init));
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } });
    return m;
  };
  const make = () => {
    const p = new PlayPipeline(() => ({ width: 1280, height: 720 }));
    const volumes: number[] = [];
    return { p, volumes, s: new SoundSettings({ board: p.engine.board, act: (a) => void p.act(a, 0), volume: (v) => volumes.push(v) }) };
  };

  it('are remembered, and reach the board and the sound', () => {
    const m = store();
    const { p, s, volumes } = make();
    s.apply();
    expect([s.scale, s.octave('harp'), s.volume]).toEqual(['pentatonic', 0, DEFAULT_VOLUME]);
    s.setScale('hijaz');
    s.setOctave('harp', -1);
    s.setOctave('bass', -3); // no lower octave
    s.setVolume(1.4);
    expect([p.engine.board.scale, p.engine.board.octave('harp'), p.engine.board.octave('bass'), volumes]).toEqual(['hijaz', -1, 0, [1]]);
    s.standard();
    expect([p.engine.board.scale, p.engine.board.octave('harp'), s.scale]).toEqual(['pentatonic', 0, 'hijaz']);
    const again = new SoundSettings({ board: p.engine.board, act: () => {}, volume: () => {} });
    expect([again.scale, again.octave('harp'), again.volume, m.size]).toEqual(['hijaz', -1, 1, 3]);
  });

  it('nonsense or blocked storage gives the defaults', () => {
    store({ 'taut.scale': '"x"', 'taut.octaves': '7', 'taut.volume': '"loud"' });
    expect([make().s.scale, make().s.octave('oud'), make().s.volume]).toEqual(['pentatonic', 0, DEFAULT_VOLUME]);
    vi.stubGlobal('window', { get localStorage() { throw new Error('blocked'); } });
    const { s } = make();
    s.setScale('blues');
    expect(s.scale).toBe('blues');
  });
});

describe('volume', () => {
  it('the default is the level the voices are matched at; 0 is silent', () => {
    expect(volumeGain(DEFAULT_VOLUME)).toBe(MASTER);
    expect(volumeGain(0)).toBe(0);
    expect(volumeGain(1)).toBeLessThan(1.05);
  });

  it('a change glides (no jump in the sound), and full volume stays under the ceiling', () => {
    const m = new Mixer(SR);
    for (let k = 0; k < 6; k++) m.pluck({ freq: midiToHz(48 + 4 * k), strength: 1, position: 0.3, direction: 1, pan: 0, voicing: VOICING.guitar, seed: k + 1 });
    const L = new Float32Array(128);
    const R = new Float32Array(128);
    let biggest = 0;
    let before = 0;
    let quiet = 0;
    for (let b = 0; b < 400; b++) {
      if (b === 100) m.master = volumeGain(1);
      if (b === 200) m.master = 0;
      m.render(L, R);
      quiet = peak(L);
      expect(quiet).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6);
      if (b === 200) {
        // 10 ms down to nothing: no step larger than the sound's own.
        for (const x of L) biggest = Math.max(biggest, Math.abs(x - before)), (before = x);
      }
      before = L[127]!;
    }
    expect(quiet).toBe(0);
    expect(biggest).toBeLessThan(0.2);
  });
});
