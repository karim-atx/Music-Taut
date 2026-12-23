/** Messages from the page to the string-synthesis worklet. */
import type { InstrumentId } from '../model/instruments';
import type { ScaleId } from '../model/pitch';
import type { StyleId } from '../model/styles';
import type { OtherString } from './sympathy';

export interface NoteMessage {
  type: 'pluck';
  instrument: InstrumentId;
  freq: number;
  strength: number;
  position: number;
  direction: number;
  pan: number;
  stringId?: number;
  /** 'tick': the soft fret tick while stretching. */
  kind?: 'note' | 'tick';
  /** Playing style; default 'single'. */
  style?: StyleId;
  /** The string's MIDI note (for the chord notes of a style). */
  midi?: number;
  /** The scale the string was made in (minor has its own chords); default 'pentatonic'. */
  scale?: ScaleId;
  /** The other pinned strings: up to two an octave or a fifth away ring along (sympathy.ts). */
  others?: OtherString[];
}

/**
 * A bow on a string: the first message starts it, the next ones move it
 * (`speed` 0..1 sets loudness and brightness). Send one at least every
 * `BOW.lostMs` (player.ts), or the bow lifts by itself.
 */
export interface BowMessage {
  type: 'bow';
  stringId: number;
  instrument: InstrumentId;
  freq: number;
  pan: number;
  speed: number;
}

export type ToWorklet =
  | NoteMessage
  | BowMessage
  | { type: 'bowEnd'; stringId: number }
  /** Cheaper sound for slow devices: no room, no strings ringing along, fewer voices. */
  | { type: 'light'; on: boolean }
  | { type: 'stop'; fadeMs: number; stringId?: number }
  | { type: 'master'; gain: number };

/** Messages back to the page: the strings whose drone is sounding, whenever that changes. */
export type FromWorklet = { type: 'droning'; ids: number[] };

export interface WorkletOptions {
  /** Notes to play at time 0 (used by the offline self-test, where messages could arrive late). */
  initial?: NoteMessage[];
}
