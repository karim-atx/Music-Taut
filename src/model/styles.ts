/**
 * The seven playing styles (PLAN.md, Instruments and playing styles).
 * Pure data and lookups: no DOM, canvas or audio. The player chooses the
 * style on screen; a string keeps the style it was made with until changed.
 */
export type StyleId = 'single' | 'harmonic' | 'arpeggio' | 'tremolo' | 'double' | 'chord' | 'drone';

export interface PlayingStyle {
  id: StyleId;
  /** Short name for buttons and tags. */
  name: string;
  /** What the player hears, in a few plain words. */
  hint: string;
  /** Lines drawn for the string. */
  lines: 1 | 2 | 3;
}

export const STYLES: readonly PlayingStyle[] = [
  { id: 'single', name: 'Single', hint: 'One note', lines: 1 },
  { id: 'harmonic', name: 'Harmonic', hint: 'A bell-like note, an octave up', lines: 1 },
  { id: 'arpeggio', name: 'Arpeggio', hint: 'Three notes, one after another', lines: 3 },
  { id: 'tremolo', name: 'Tremolo', hint: 'One note, repeated fast', lines: 1 },
  { id: 'double', name: 'Double', hint: 'Two strings, an octave apart', lines: 2 },
  { id: 'chord', name: 'Chord', hint: 'Three notes together', lines: 3 },
  { id: 'drone', name: 'Drone', hint: 'A soft note that keeps going', lines: 1 },
];

export const DEFAULT_STYLE: StyleId = 'single';

export function playingStyle(id: StyleId): PlayingStyle {
  return STYLES.find((s) => s.id === id)!;
}

export function isStyleId(x: unknown): x is StyleId {
  return STYLES.some((s) => s.id === x);
}
