/**
 * Songs to play along (PLAN.md, Songs): Taut sets up a string for each note and lights the next one. Pure.
 *
 * Only tunes long out of copyright: traditional ones, and composers who died long ago (Beethoven, Sayed Darwish, d.
 * 1923). Of Bint El Shalabiya only the old folk part is here, not the middle the Rahbani brothers added. The Arabic and
 * Lebanese ones were taken from written scores (docs/PLAN.md, Songs, names them). MIDI notes around middle C;
 * `forInstrument` moves them by whole octaves to where the instrument sounds best.
 */
import { instrument, type InstrumentId } from './instruments';
import type { ScaleId } from './scales';

/** One string for each different note: more than a player can make, because only the lit one sounds. */
export const SONG_STRINGS = 9;

export const SONG_GROUPS = [
  { id: 'english', name: 'English' },
  { id: 'arabic', name: 'Arabic' },
  { id: 'lebanese', name: 'Lebanese' },
] as const;
export type SongGroup = (typeof SONG_GROUPS)[number]['id'];

export interface Song {
  id: string;
  group: SongGroup;
  name: string;
  /** Its name in Arabic. */
  arabic?: string;
  /** For the list, where there is no Arabic name. */
  hint?: string;
  notes: readonly number[];
  /** How its notes are written (E♭ or D♯). */
  scale: ScaleId;
}

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
/**
 * Notes as musicians write them: "C D E♭". From middle C up; a comma lowers by an octave (B,), an apostrophe raises (C').
 * b is flat, # is sharp, h is half flat (a quarter tone).
 */
export function tune(text: string): number[] {
  return text.trim().split(/[\s|]+/).map((t) => {
    const m = /^([A-G])([b#h]?)([,']?)$/.exec(t);
    if (!m) throw new Error(`Not a note: ${t}`);
    return 60 + STEP[m[1]!]! + ({ b: -1, '#': 1, h: -0.5 }[m[2]!] ?? 0) + ({ ',': -12, "'": 12 }[m[3]!] ?? 0);
  });
}

const twinkle = 'C C G G A A G | F F E E D D C';

export const SONGS: readonly Song[] = [
  { id: 'mary', group: 'english', scale: 'major', name: 'Mary Had a Little Lamb', hint: 'The easiest', notes: tune('E D C D E E E | D D D | E G G | E D C D E E E E | D D E D C') },
  { id: 'jingle', group: 'english', scale: 'major', name: 'Jingle Bells', hint: 'The chorus', notes: tune('E E E | E E E | E G C D E | F F F F F E E E E | G G F D C') },
  { id: 'birthday', group: 'english', scale: 'major', name: 'Happy Birthday', hint: 'For someone you love', notes: tune("G, G, A, G, C B, | G, G, A, G, D C | G, G, G E C B, A, | F F E C D C") },
  { id: 'twinkle', group: 'english', scale: 'major', name: 'Twinkle Twinkle', hint: 'A lullaby', notes: tune(`${twinkle} | G G F F E E D | G G F F E E D | ${twinkle}`) },
  { id: 'row', group: 'english', scale: 'major', name: 'Row Your Boat', hint: 'Sing it as a round', notes: tune("C C C D E | E D E F G | C' C' C' G G G E E E C C C | G F E D C") },
  { id: 'ode', group: 'english', scale: 'major', name: 'Ode to Joy', hint: 'Beethoven', notes: tune('E E F G G F E D C C D E E D D | E E F G G F E D C C D E D C C') },

  { id: 'helwa', group: 'arabic', scale: 'hijaz', name: 'El Helwa Di', arabic: 'الحلوة دي', notes: tune("A D' D' D' D' | E' D' C#' Bb C#' | A C#' C#' C#' C#' | D' C#' Bb A Bb | A Bb A Bb D' C#' | C#' Bb Bb A A | G A Bb C#' D' C#' | C#' Bb Bb A A") },
  { id: 'nourha', group: 'arabic', scale: 'major', name: 'Talaat Ya Mahla Nourha', arabic: 'طلعت يا محلا نورها', notes: tune("E D C | D E D C C B, C | G, C D E | D C E D | C C D E F E D | D E D C C G, | G G F E E D | D C D E D C C") },
  { id: 'lamma', group: 'arabic', scale: 'minor', name: 'Lamma Bada', arabic: 'لما بدا يتثنى', notes: tune("G, C D Eb F Eb Eb D D C C B, C | G, C D Eb F Eb Eb D D C C B, C | D Eb F G F Eb D D C C B, C") },

  { id: 'shalabiya', group: 'lebanese', scale: 'minor', name: 'Bint El Shalabiya', arabic: 'البنت الشلبية', notes: tune("G G G G | Ab G F Ab G | G Ab C' | B Ab Ab G F | Ab Ab G | G F Eb F Eb D | C D Eb F Eb Eb D | D C C B, C | Ab Ab G | G F Eb F Eb D | C D Eb F Eb Eb D | D C C B, C") },
  { id: 'rozana', group: 'lebanese', scale: 'major', name: 'Al Rozana', arabic: 'عالروزنا', notes: tune('E E E | F D E F | G E F G E F | D G F F E D F | E | E E E | F E D D E D | C E D D C C B, | C E D D C C B, | C') },
  { id: 'dalouna', group: 'lebanese', scale: 'bayati', name: 'Ala Dalouna', arabic: 'على دلعونا', notes: tune('D A A A | G A Bb A G | F G | F G A G F | Eh G G Eh | F G F Eh D') },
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

  /** Its home note: the one it ends on. */
  get home(): number {
    return this.song.notes[this.song.notes.length - 1]!;
  }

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
  const gap = Math.min(across / count, Math.max(along * 0.17, 64), Math.max(along / Math.max(1, count - 1), 44));
  return Array.from({ length: count }, (_, i) => {
    const half = (along / 2) * (1 - (0.42 * i) / Math.max(1, count - 1));
    const off = (i - (count - 1) / 2) * gap;
    // Upright, the low string is at the bottom.
    return wide ? [{ x: cx + off, y: cy - half }, { x: cx + off, y: cy + half }] : [{ x: cx - half, y: cy - off }, { x: cx + half, y: cy - off }];
  });
}
