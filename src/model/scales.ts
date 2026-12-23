/**
 * The scales a player can choose (PLAN.md, Sound design: Scales). Pure.
 *
 * Notes are semitones above C, 0 up to 12. A fraction is a quarter tone: 3.5 is E half flat, halfway between E flat
 * and E. The maqamat are written from their usual home note (Rast from C; Hijaz and Bayati from D) in the usual 24 equal
 * steps to the octave. The home note does not change what can be played: a string can take any note of the scale.
 */
export type ScaleId = 'pentatonic' | 'major' | 'minor' | 'minor-pentatonic' | 'blues' | 'chromatic' | 'hijaz' | 'rast' | 'bayati';

export interface Scale {
  id: ScaleId;
  /** Name for the settings list. */
  name: string;
  /** One plain line under the name. */
  hint: string;
  /** Its notes as semitones above C, ascending. */
  steps: readonly number[];
  /** Black-key notes written with a flat in this scale (E♭, not D♯). */
  flats: readonly number[];
}

/** In the order to show them; the first is the default. */
export const SCALE_LIST: readonly Scale[] = [
  { id: 'pentatonic', name: 'Major pentatonic', hint: 'Five notes that always sound good together', steps: [0, 2, 4, 7, 9], flats: [] },
  { id: 'major', name: 'Major', hint: 'Bright and familiar, like do re mi', steps: [0, 2, 4, 5, 7, 9, 11], flats: [] },
  { id: 'minor', name: 'Minor', hint: 'Darker and sadder than major', steps: [0, 2, 3, 5, 7, 8, 10], flats: [3, 8, 10] },
  { id: 'minor-pentatonic', name: 'Minor pentatonic', hint: 'Five notes, good for rock and folk', steps: [0, 3, 5, 7, 10], flats: [3, 10] },
  { id: 'blues', name: 'Blues', hint: 'Minor pentatonic with one extra blue note', steps: [0, 3, 5, 6, 7, 10], flats: [3, 6, 10] },
  { id: 'hijaz', name: 'Maqam Hijaz', hint: 'The wide step often heard in Arabic music', steps: [0, 2, 3, 6, 7, 9, 10], flats: [3, 10] },
  { id: 'rast', name: 'Maqam Rast', hint: 'Warm and proud, with quarter tones', steps: [0, 2, 3.5, 5, 7, 9, 10.5], flats: [] },
  { id: 'bayati', name: 'Maqam Bayati', hint: 'Soft and tender, with a quarter tone', steps: [0, 2, 3.5, 5, 7, 9, 10], flats: [10] },
  { id: 'chromatic', name: 'Chromatic', hint: 'Every note, for playing any tune', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], flats: [] },
];

export const DEFAULT_SCALE: ScaleId = 'pentatonic';

export const scaleOf = (id: ScaleId): Scale => SCALE_LIST.find((s) => s.id === id)!;

export const isScaleId = (v: unknown): v is ScaleId => SCALE_LIST.some((s) => s.id === v);

/** Notes of each scale, semitones above C. */
export const SCALES = Object.fromEntries(SCALE_LIST.map((s) => [s.id, s.steps])) as Record<ScaleId, readonly number[]>;

export const inScale = (midi: number, scale: ScaleId): boolean => SCALES[scale].includes(((midi % 12) + 12) % 12);

const SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];

/** MIDI note to a name like "A4" (middle C = C4), spelled as the scale is usually written. Quarter tones: "E½♭4" is E half flat. */
export function noteName(midi: number, scale: ScaleId = DEFAULT_SCALE): string {
  const pc = ((midi % 12) + 12) % 12;
  if (Number.isInteger(midi)) return `${(scaleOf(scale).flats.includes(pc) ? FLAT : SHARP)[pc]}${Math.floor(midi / 12) - 1}`;
  // Halfway between two keys, one of which is white: the note above lowered, or the note below raised.
  const up = Math.ceil(midi);
  const above = SHARP[((up % 12) + 12) % 12]!;
  if (above.length === 1) return `${above}½♭${Math.floor(up / 12) - 1}`;
  return `${SHARP[Math.floor(pc)]}½♯${Math.floor(midi / 12) - 1}`;
}

/** Three-note chords that sound at rest, as semitones above the string's own note, best first: major and minor, then their inversions. */
const TRIADS = [[0, 4, 7], [0, 3, 7], [0, 3, 8], [0, 5, 9], [0, 4, 9], [0, 5, 8]] as const;
/** No such chord in the scale: an open fifth or fourth with the octave, or two octaves. */
const OPEN = [[0, 7, 12], [0, 5, 12]] as const;

/**
 * The chord on a note of the scale (Chord and Arpeggio), as semitones above it: only notes of the scale, none of them
 * clashing. A note that is not in the scale (a string from before the scale changed) gets an open fifth and octave.
 */
export function chordSteps(midi: number, scale: ScaleId = DEFAULT_SCALE): readonly [number, number, number] {
  if (!inScale(midi, scale)) return OPEN[0];
  const fits = (c: readonly number[]) => c.every((s) => inScale(midi + s, scale));
  return TRIADS.find(fits) ?? OPEN.find(fits) ?? [0, 12, 24];
}
