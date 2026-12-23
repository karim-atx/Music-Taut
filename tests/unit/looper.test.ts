/** The looper: when it starts and closes, how long a loop is, layers, and that it repeats to the sample (audio/looper.ts, player.ts). */
import { describe, expect, it } from 'vitest';
import { LOOP, Looper, loopLength } from '../../src/audio/looper';
import { Player } from '../../src/audio/player';
import type { NoteMessage } from '../../src/audio/protocol';
import { midiToHz } from '../../src/model/pitch';

const SR = 8000;
const note = (midi: number, stringId = midi, extra: Partial<NoteMessage> = {}): NoteMessage => ({ type: 'pluck', instrument: 'guitar', freq: midiToHz(midi), strength: 0.8, position: 0.3, direction: 1, pan: 0, stringId, midi, style: 'single', ...extra });

describe('loop length', () => {
  it('four even notes make four beats, however late the loop is closed', () => {
    const four = [0, 0.5, 1, 1.5];
    for (const closed of [1.6, 1.9, 2, 2.2, 2.9, 3.4, 4]) expect(loopLength(four, closed), `closed at ${closed}`).toBeCloseTo(2, 5);
  });
  it('a rest at the end counts when it makes the beats even, and a waltz stays one when closed on the beat', () => {
    expect(loopLength([0, 0.5, 1], 2)).toBeCloseTo(2, 5);
    expect(loopLength([0, 0.5, 1], 1.5)).toBeCloseTo(1.5, 5);
  });
  it('uneven hands: the usual gap counts, and a strum is one beat', () => {
    expect(loopLength([0, 0.02, 0.04, 0.47, 1.02, 1.5], 2.6)).toBeCloseTo(2, 1);
  });
  it('one note: as long as the player waits', () => expect(loopLength([0], 1.7)).toBe(1.7));
});

describe('looper', () => {
  const at = (s: number) => Math.round(s * SR);
  const played = (l: Looper, from: number, to: number) => l.due(at(from), at(to)).flatMap((d) => (d.m?.type === 'pluck' ? [[+(d.at / SR).toFixed(3), d.m.midi]] : []));

  it('starts with the first note, closes by itself when the playing stops, and starts again from the top', () => {
    const l = new Looper(SR);
    l.press(0);
    expect(l.state).toBe('ready');
    [3, 3.5, 4, 4.5].forEach((t, i) => l.heard(note(60 + i), at(t)));
    let t = 4.5;
    for (; l.state === 'recording'; t += 0.01) l.tick(at(t), false);
    expect(t - 4.5).toBeCloseTo(LOOP.silence, 1);
    expect(l.seconds).toBeCloseTo(2, 2);
    const begin = t - 0.01;
    expect(played(l, begin, begin + 2).map((x) => x[1])).toEqual([60, 61, 62, 63]);
  });

  it('closed with the button on the beat, it goes on in time', () => {
    const l = new Looper(SR);
    l.press(0);
    [1, 1.5, 2, 2.5].forEach((t, i) => l.heard(note(60 + i), at(t)));
    l.press(at(2.8));
    expect(played(l, 2.8, 5)).toEqual([[3, 60], [3.5, 61], [4, 62], [4.5, 63]]);
  });

  it('a layer ends by itself after one round; undo takes it away, and then the loop', () => {
    const l = new Looper(SR);
    l.press(0);
    [0, 0.5, 1, 1.5].forEach((t) => l.heard(note(60), at(t)));
    l.press(at(2));
    l.press(at(2.1));
    expect(l.state).toBe('layer-ready');
    l.heard(note(72), at(3.25));
    l.heard(note(74), at(4.75));
    l.tick(at(5.2), false);
    expect(l.state).toBe('layering');
    expect(played(l, 5, 5.25).length, 'not repeated while it is being played').toBe(1);
    l.tick(at(5.25), false);
    expect([l.state, l.layerCount]).toEqual(['playing', 2]);
    expect(played(l, 6, 8).filter((x) => x[1]! > 70)).toEqual([[6.75, 74], [7.25, 72]]);
    l.undo();
    expect([l.state, l.layerCount]).toEqual(['playing', 1]);
    l.undo();
    expect(l.state).toBe('off');
    expect(l.due(at(8), at(12))).toEqual([]);
  });

  it('no more than the layers there is room for, and a loop never longer than the limit', () => {
    const l = new Looper(SR);
    l.press(0);
    l.heard(note(60), 0);
    l.press(at(1));
    for (let i = 1; i < LOOP.layers; i++) {
      l.press(at(10 * i));
      l.heard(note(61), at(10 * i));
      l.tick(at(10 * i + 2), false);
    }
    expect(l.layerCount).toBe(LOOP.layers);
    l.press(at(100));
    expect(l.state).toBe('playing');
    const long = new Looper(SR);
    long.press(0);
    long.heard(note(60), 0);
    long.tick(at(LOOP.longest), true);
    expect([long.state, long.seconds]).toEqual(['playing', LOOP.longest]);
  });

  it('paused, it is silent, keeps its layers and starts again from the top; an unfinished one is dropped', () => {
    const l = new Looper(SR);
    l.press(0);
    l.heard(note(60), 0);
    l.pause();
    expect(l.state).toBe('off');
    l.press(0);
    l.heard(note(60), 0);
    l.press(at(1));
    l.pause();
    expect(l.due(at(1), at(5))).toEqual([]);
    l.press(at(7.3));
    expect(played(l, 7.3, 8.4)).toEqual([[7.3, 60], [8.3, 60]]);
  });
});

describe('loop sound', () => {
  /** Runs the player as the worklet does, 128 samples at a time, with messages at their times (seconds). */
  function run(seconds: number, events: [number, (p: Player) => void][], p = new Player(SR)): { out: Float32Array; p: Player } {
    const out = new Float32Array(Math.round(seconds * SR));
    const todo = [...events];
    for (let i = 0; i < out.length; i += 128) {
      while (todo.length && todo[0]![0] * SR <= i) todo.shift()![1](p);
      const n = Math.min(128, out.length - i);
      p.render(out.subarray(i, i + n), new Float32Array(n));
    }
    return { out, p };
  }
  const energy = (x: Float32Array, a: number, b: number) => {
    let e = 0;
    for (let i = Math.round(a * SR); i < b * SR; i++) e += x[i]! ** 2;
    return e;
  };
  const loop = (what: 'press' | 'undo' | 'clear') => (p: Player) => p.handle({ type: 'loop', do: what });
  const play = (m: NoteMessage) => (p: Player) => p.handle(m);
  const short = { instrument: 'violin' as const };

  it('is heard again each round, says which string moves, and stops when it is ended', () => {
    const p = new Player(SR);
    const looped: number[] = [];
    p.onLooped = (m) => looped.push(m.stringId!);
    const { out } = run(9, [[0, loop('press')], [0.2, play(note(76, 5, short))], [1.2, play(note(76, 5, short))], [2.1, loop('press')], [6.5, loop('clear')]], p);
    for (const t of [2.2, 3.2, 4.2, 5.2]) expect(energy(out, t - 0.05, t + 0.25), `round at ${t}`).toBeGreaterThan(5 * energy(out, t - 0.4, t - 0.1));
    expect(looped.every((id) => id === 5)).toBe(true);
    expect(looped.length).toBeGreaterThanOrEqual(4);
    expect(energy(out, 8, 9)).toBeLessThan(1e-4);
  });

  it('a tick, or a string snapping into place, neither starts a loop nor goes into it', () => {
    const { p } = run(1, [[0, loop('press')], [0.1, play(note(60, 1, { kind: 'twang' }))], [0.2, play(note(60, 1, { kind: 'tick' }))]]);
    expect(p.loop.state).toBe('ready');
  });

  it('clearing the strings leaves the loop playing; leaving the page pauses it', () => {
    const events: [number, (p: Player) => void][] = [[0, loop('press')], [0, play(note(76, 1, short))], [1, loop('press')], [1.1, (p) => p.handle({ type: 'stop', fadeMs: 50, keepLoop: true })]];
    const { out, p } = run(3, events);
    expect(p.loop.state).toBe('playing');
    expect(energy(out, 2, 2.3)).toBeGreaterThan(0.01);
    p.handle({ type: 'stop', fadeMs: 50 });
    expect(p.loop.state).toBe('paused');
  });

  it('a drone in a loop does not pile up, and ends with the loop', () => {
    const drone = note(50, 2, { style: 'drone' });
    const { p, out } = run(9, [[0, loop('press')], [0, play(drone)], [1.5, loop('press')], [2, (q) => q.handle({ type: 'stop', fadeMs: 50, stringId: 2 })]]);
    expect(p.mixer.sustained('drone').length).toBe(1);
    expect(p.droning()).toEqual([]);
    p.handle({ type: 'loop', do: 'clear' });
    run(1, [], p);
    expect(p.mixer.sustained('drone')).toEqual([]);
    expect(Math.max(...out)).toBeLessThan(0.9);
  });
});
