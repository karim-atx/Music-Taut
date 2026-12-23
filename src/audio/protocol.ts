/** Messages from the page to the string-synthesis worklet. */
import type { InstrumentId } from '../model/instruments';
import type { ScaleId } from '../model/scales';
import type { StyleId } from '../model/styles';
import type { LoopState } from './looper';
import type { SpaceId } from './spaces';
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
  /** 'tick': the soft fret tick while stretching; 'twang': a string snapping into place. Neither goes into a loop. */
  kind?: 'note' | 'tick' | 'twang';
  /** Playing style; default 'single'. */
  style?: StyleId;
  /** The string's MIDI note (for the chord notes of a style). */
  midi?: number;
  /** The scale that note is from: chords stay inside it. */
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
  /** Without a string: everything, and a loop pauses, unless it is to go on (`keepLoop`: the strings were cleared). */
  | { type: 'stop'; fadeMs: number; stringId?: number; keepLoop?: boolean }
  /** The looper (looper.ts). */
  | { type: 'loop'; do: 'press' | 'undo' | 'clear' }
  /** What the strings sound in (spaces.ts). */
  | { type: 'space'; space: SpaceId };

/** The loop as the page shows it; `at`: where in it the sound was when this was sent, seconds. */
export interface LoopInfo {
  state: LoopState;
  layers: number;
  seconds: number;
  at: number;
}

/**
 * Messages back to the page: the strings whose drone is sounding and the state of the loop, whenever they change, and
 * each string a loop plays, so it moves on screen.
 */
export type FromWorklet = { type: 'droning'; ids: number[] } | ({ type: 'loop' } & LoopInfo) | { type: 'looped'; stringId: number; midi: number; strength: number; position: number; direction: number };

export interface WorkletOptions {
  /** Notes to play at time 0 (used by the offline self-test, where messages could arrive late). */
  initial?: NoteMessage[];
}
