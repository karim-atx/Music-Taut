/** Songs (model/songs.ts): playable with six strings on every instrument, and playing one note by note. */
import { describe, expect, it } from 'vitest';
import { INSTRUMENTS } from '../../src/model/instruments';
import { REPEAT_MS, SONGS, SONG_GROUPS, SONG_STRINGS, SongPlay, forInstrument, songLayout, songStrings, tune } from '../../src/model/songs';
import { StringBoard } from '../../src/model/strings';
import { noteName } from '../../src/model/scales';

describe('songs', () => {
  it.each(SONGS.map((s) => [s.name, s] as const))('%s: not too many strings, in range of every instrument, every note writable', (_n, s) => {
    const notes = songStrings(s);
    expect(notes.length).toBeLessThanOrEqual(SONG_STRINGS);
    expect(notes.map((n) => noteName(n, s.scale)).join(' ')).not.toContain('undefined');
    for (const i of INSTRUMENTS) {
      const up = forInstrument(s, i.id);
      expect(Math.abs(up % 12)).toBe(0);
      expect(notes[0]! + up, i.id).toBeGreaterThanOrEqual(i.range[0]);
      expect(notes.at(-1)! + up, i.id).toBeLessThanOrEqual(i.range[1]);
    }
  });

  it('notes are read as musicians write them, quarter tones too', () => {
    expect(tune("C B, | Eb C#' Eh")).toEqual([60, 59, 63, 73, 63.5]);
    expect(() => tune('H')).toThrow();
    const dalouna = SONGS.find((s) => s.id === 'dalouna')!;
    expect(songStrings(dalouna).map((n) => noteName(n, dalouna.scale))).toEqual(['D4', 'E½♭4', 'F4', 'G4', 'A4', 'B♭4']);
    const helwa = SONGS.find((s) => s.id === 'helwa')!;
    expect(songStrings(helwa).map((n) => noteName(n, helwa.scale))).toEqual(['G4', 'A4', 'B♭4', 'C♯5', 'D5', 'E5']);
  });

  it('every group has songs, few enough for the list on a phone', () => {
    for (const g of SONG_GROUPS) {
      const n = SONGS.filter((s) => s.group === g.id).length;
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(6);
    }
  });

  it('only the lit string counts; a finger swinging back does not play it twice', () => {
    const mary = SONGS.find((s) => s.id === 'mary')!;
    const ids = new Map(songStrings(mary).map((n, i) => [n, i + 1]));
    const p = new SongPlay(mary, ids);
    expect([p.next, p.after, p.times]).toEqual([3, 2, 1]);
    expect(p.hit(1, 0)).toBe(false);
    expect(p.at).toBe(0);
    let t = 0;
    for (const n of mary.notes) {
      t += 400;
      expect(p.done).toBe(false);
      expect(p.hit(ids.get(n)!, t)).toBe(true);
      expect(p.hit(ids.get(n)!, t + REPEAT_MS - 20)).toBe(false);
    }
    expect([p.done, p.next, p.times]).toEqual([true, null, 0]);
    const q = new SongPlay(mary, ids);
    for (let i = 0; i < 4; i++) q.hit(q.next!, i * 400);
    expect(q.times, 'E E E').toBe(3);
  });

  it('the strings stay in the free area, longest the lowest, and apart from each other', () => {
    for (const area of [{ x0: 95, y0: 120, x1: 366, y1: 640 }, { x0: 100, y0: 84, x1: 700, y1: 320 }, { x0: 24, y0: 84, x1: 1280, y1: 780 }])
      for (const n of [4, 6, 9]) {
        const all = songLayout(n, area);
        const len = all.map(([a, b]) => Math.hypot(a.x - b.x, a.y - b.y));
        for (const p of all.flat()) {
          expect(p.x).toBeGreaterThanOrEqual(area.x0);
          expect(p.x).toBeLessThanOrEqual(area.x1);
          expect(p.y).toBeGreaterThanOrEqual(area.y0);
          expect(p.y).toBeLessThanOrEqual(area.y1);
        }
        for (let i = 1; i < n; i++) {
          expect(len[i]!).toBeLessThan(len[i - 1]!);
          expect(Math.hypot(all[i]![0].x - all[i - 1]![0].x, all[i]![0].y - all[i - 1]![0].y)).toBeGreaterThan(30);
        }
      }
  });

  it('setting up a song replaces the strings, and one undo brings them back', () => {
    const b = new StringBoard();
    b.add({ x: 0, y: 0 }, { x: 0.4, y: 0 }, 0.14, 'oud', 0);
    b.arrange([60, 62, 64].map((note, i) => ({ a: { x: 0, y: i * 0.1 }, b: { x: 0.3, y: i * 0.1 }, note })), 0.14, 'harp', 'major', 1000);
    expect(b.strings.filter((s) => s.state === 'pinned').map((s) => [s.instrument, s.note])).toEqual([['harp', 60], ['harp', 62], ['harp', 64]]);
    expect(b.pluckable(b.strings.at(-1)!, 2000)).toBe(true);
    b.undo(3000);
    expect(b.strings.filter((s) => s.state === 'pinned').map((s) => s.instrument)).toEqual(['oud']);
    b.undo(4000);
    expect(b.pinnedCount).toBe(0);
    expect(b.canUndo).toBe(false);
  });
});
