/**
 * Songs to play along (PLAN.md, Songs): Taut sets up a string for each note and lights the next one. Pure.
 *
 * Only tunes long out of copyright, with at most six different notes (the string limit). MIDI notes around middle C;
 * `forInstrument` moves them by whole octaves to where the instrument sounds best.
 */
import { instrument, type InstrumentId } from './instruments';

const [C, D, E, F, G, A] = [60, 62, 64, 65, 67, 69] as const;

export interface Song {
  id: string;
  name: string;
  /** For the list. */
  hint: string;
  notes: readonly number[];
}

export const SONGS: readonly Song[] = [
  { id: 'mary', name: 'Mary Had a Little Lamb', hint: 'Four strings, the easiest', notes: [E, D, C, D, E, E, E, D, D, D, E, G, G, E, D, C, D, E, E, E, E, D, D, E, D, C] },
  { id: 'jingle', name: 'Jingle Bells', hint: 'Five strings, the chorus', notes: [E, E, E, E, E, E, E, G, C, D, E, F, F, F, F, F, E, E, E, E, G, G, F, D, C] },
  { id: 'ode', name: 'Ode to Joy', hint: 'Five strings, Beethoven', notes: [E, E, F, G, G, F, E, D, C, C, D, E, E, D, D, E, E, F, G, G, F, E, D, C, C, D, E, D, C, C] },
  { id: 'twinkle', name: 'Twinkle Twinkle', hint: 'Six strings', notes: [C, C, G, G, A, A, G, F, F, E, E, D, D, C, G, G, F, F, E, E, D, G, G, F, F, E, E, D, C, C, G, G, A, A, G, F, F, E, E, D, D, C] },
];

/** Its different notes, lowest first: one string each. */
export const songStrings = (song: Song): number[] => [...new Set(song.notes)].sort((a, b) => a - b);

/** How many semitones (whole octaves) the song moves for this instrument: all of it in range, nearest a little above the middle (small speakers hardly play low notes). */
export function forInstrument(song: Song, id: InstrumentId): number {
  const notes = songStrings(song);
  const [lo, hi] = instrument(id).range;
  const middle = (notes[0]! + notes[notes.length - 1]!) / 2 - 6;
  const fits = [-36, -24, -12, 0, 12, 24].filter((o) => notes[0]! + o >= lo && notes[notes.length - 1]! + o <= hi);
  return fits.sort((a, b) => Math.abs(middle + a - (lo + hi) / 2) - Math.abs(middle + b - (lo + hi) / 2) || a - b)[0] ?? 0;
}

/** A finger coming back over the string it just played does not play it again within this time, ms. */
export const REPEAT_MS = 220;

/** Where the player is in a song. `strings`: the string (id) of each different note. */
export class SongPlay {
  /** The next note's place in the song; the song's length when it is over. */
  at = 0;
  private last = { id: -1, t: -Infinity };

  constructor(
    readonly song: Song,
    private readonly strings: ReadonlyMap<number, number>,
  ) {}

  get done(): boolean {
    return this.at >= this.song.notes.length;
  }

  private idAt(i: number): number | null {
    const n = this.song.notes[i];
    return n === undefined ? null : (this.strings.get(n) ?? null);
  }

  /** The string to play now. */
  get next(): number | null {
    return this.idAt(this.at);
  }

  /** How many times in a row it comes. */
  get times(): number {
    let n = 0;
    while (this.next !== null && this.idAt(this.at + n) === this.next) n++;
    return n;
  }

  /** The other string that comes after that. */
  get after(): number | null {
    return this.idAt(this.at + this.times);
  }

  owns(id: number): boolean {
    return [...this.strings.values()].includes(id);
  }

  /** The player flicked this string: is it the one, and does it sound? The others stay quiet, so passing over them never spoils the tune. */
  hit(id: number, t: number): boolean {
    if (id !== this.next || (id === this.last.id && t - this.last.t < REPEAT_MS)) return false;
    this.last = { id, t };
    this.at++;
    return true;
  }
}

type Pt = { x: number; y: number };
/**
 * Where the strings go in the free part of the picture (any unit, y down), lowest note first: longest to shortest, like
 * a harp. Side by side on a wide picture, above each other on an upright one, never so far apart that a hand has to travel.
 */
export function songLayout(count: number, area: { x0: number; y0: number; x1: number; y1: number }): [Pt, Pt][] {
  const w = area.x1 - area.x0;
  const h = area.y1 - area.y0;
  const cx = (area.x0 + area.x1) / 2;
  const cy = (area.y0 + area.y1) / 2;
  const wide = w > h;
  const across = wide ? w : h;
  const along = wide ? h : w;
  const gap = Math.min(across / count, Math.max(along * 0.17, 64));
  return Array.from({ length: count }, (_, i) => {
    const half = (along / 2) * (1 - (0.42 * i) / Math.max(1, count - 1));
    const off = (i - (count - 1) / 2) * gap;
    // Upright, the low string is at the bottom.
    return wide ? [{ x: cx + off, y: cy - half }, { x: cx + off, y: cy + half }] : [{ x: cx - half, y: cy - off }, { x: cx + half, y: cy - off }];
  });
}
