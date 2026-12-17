/** Messages from the page to the string-synthesis worklet. */
import type { InstrumentId } from '../model/instruments';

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
}

export type ToWorklet = NoteMessage | { type: 'stop'; fadeMs: number; stringId?: number } | { type: 'master'; gain: number };

export interface WorkletOptions {
  /** Notes to play at time 0 (used by the offline self-test, where messages could arrive late). */
  initial?: NoteMessage[];
}
