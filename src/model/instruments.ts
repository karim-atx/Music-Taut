/**
 * The six instruments (PLAN.md, Instruments and playing styles).
 * Pure data and lookups: no DOM, canvas or audio.
 */

export type Finger = 'index' | 'middle' | 'ring' | 'pinky';
export const FINGERS: readonly Finger[] = ['index', 'middle', 'ring', 'pinky'];

export type InstrumentId = 'guitar' | 'violin' | 'harp' | 'oud' | 'bass' | 'sitar';

export interface Instrument {
  id: InstrumentId;
  /** Short name for labels and tags. */
  name: string;
  /** The finger pair that makes it (either hand can do either side). */
  fingers: readonly [Finger, Finger];
  /** String colour in dark mode (PLAN.md instrument table) and in light mode (light-mode tokens). */
  colour: { dark: string; light: string };
  /** Full range as MIDI notes (PLAN.md "Full range"). */
  range: readonly [number, number];
  /** How far its 2 octaves can be moved down and up, in whole octaves, and still sound like the instrument. */
  octaves: readonly [number, number];
}

export const INSTRUMENTS: readonly Instrument[] = [
  { id: 'guitar', name: 'Guitar', fingers: ['index', 'index'], colour: { dark: '#FFC24B', light: '#D98A00' }, range: [40, 76], octaves: [-1, 1] }, // E2–E5
  { id: 'violin', name: 'Violin', fingers: ['middle', 'middle'], colour: { dark: '#FF4F7B', light: '#E0245E' }, range: [55, 88], octaves: [0, 1] }, // G3–E6
  { id: 'harp', name: 'Harp', fingers: ['ring', 'ring'], colour: { dark: '#5CE1FF', light: '#0094C6' }, range: [36, 96], octaves: [-1, 1] }, // C2–C7
  { id: 'oud', name: 'Oud', fingers: ['pinky', 'pinky'], colour: { dark: '#A98BFF', light: '#6B47DC' }, range: [38, 74], octaves: [0, 1] }, // D2–D5
  { id: 'bass', name: 'Bass', fingers: ['index', 'middle'], colour: { dark: '#3DF0A0', light: '#00A36A' }, range: [28, 55], octaves: [0, 1] }, // E1–G3
  { id: 'sitar', name: 'Sitar', fingers: ['index', 'pinky'], colour: { dark: '#FF7A3D', light: '#E0561A' }, range: [48, 84], octaves: [-1, 1] }, // C3–C6
];

export function instrument(id: InstrumentId): Instrument {
  return INSTRUMENTS.find((i) => i.id === id)!;
}

/** The instrument made by two single-finger pinches, in either order; null for pairs with no instrument (e.g. ring + pinky). */
export function instrumentForPair(a: Finger, b: Finger): InstrumentId | null {
  const hit = INSTRUMENTS.find((i) => (i.fingers[0] === a && i.fingers[1] === b) || (i.fingers[0] === b && i.fingers[1] === a));
  return hit?.id ?? null;
}

/**
 * Preview while only one hand pinches: the instrument the same finger makes
 * on both hands (index → guitar, middle → violin, ring → harp, pinky → oud).
 */
export function instrumentForSingleFinger(f: Finger): InstrumentId {
  return instrumentForPair(f, f)!;
}
