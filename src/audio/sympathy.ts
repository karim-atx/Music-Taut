/**
 * Sympathetic resonance (PLAN.md, Sound design): a plucked string makes other
 * strings an octave or a fifth away ring along quietly, at the partial the two
 * have in common. Pure.
 */
import type { InstrumentId } from '../model/instruments';

/** Another pinned string that could ring along. */
export interface OtherString {
  stringId: number;
  instrument: InstrumentId;
  midi: number;
  pan: number;
}

/** At most this many extra voices per pluck. */
export const MAX_SYMPATHETIC = 2;

/** Semitones from the plucked string, and which partial of the other string answers; octaves answer first. */
const ANSWERS: readonly (readonly [number, number])[] = [
  [12, 1], // its own note is the plucked string's 2nd partial
  [-12, 2], // its 2nd partial is the plucked note
  [7, 2], // its 2nd partial is the plucked string's 3rd
  [-7, 3], // its 3rd partial is the plucked string's 2nd
];

export function sympathetic(played: { stringId?: number | undefined; midi: number }, others: readonly OtherString[]): (OtherString & { partial: number })[] {
  return ANSWERS.flatMap(([step, partial]) => others.filter((o) => o.stringId !== played.stringId && o.midi - played.midi === step).map((o) => ({ ...o, partial }))).slice(0, MAX_SYMPATHETIC);
}
