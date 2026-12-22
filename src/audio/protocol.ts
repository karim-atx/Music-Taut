/** Messages from the page to the string-synthesis worklet. */
import type { InstrumentId } from '../model/instruments';
import type { StyleId } from '../model/styles';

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
}

export type ToWorklet = NoteMessage | { type: 'stop'; fadeMs: number; stringId?: number } | { type: 'master'; gain: number };

/** Messages back to the page: the strings whose drone is sounding, whenever that changes. */
export type FromWorklet = { type: 'droning'; ids: number[] };

export interface WorkletOptions {
  /** Notes to play at time 0 (used by the offline self-test, where messages could arrive late). */
  initial?: NoteMessage[];
}
