/**
 * Length to pitch (PLAN.md, Sound design). Pure.
 *
 *   note = top note − round((L − L_min) / (L_max − L_min) × (notes in window − 1))
 *
 * L is the string length divided by the palm length, so moving closer to the
 * camera (or rotating the phone) does not change the note. Longer = lower.
 * Each instrument plays a 2-octave window of its range in the current scale
 * (11 notes in pentatonic). The note only changes once the length passes a
 * note boundary by 30% of a step, so a still string never flickers.
 */
import { instrument, type InstrumentId } from './instruments';

export const PITCH = {
  /** Shortest and longest string, in palm lengths. */
  lMin: 1,
  lMax: 7,
  /** Past a note boundary by this share of a step before the note changes. */
  hysteresis: 0.3,
  /** Window size in semitones (2 octaves). */
  windowSemitones: 24,
};

export type ScaleId = 'pentatonic' | 'chromatic' | 'major' | 'minor';

/** Pitch classes of each scale, rooted on C. Major pentatonic is the default. */
export const SCALES: Record<ScaleId, readonly number[]> = {
  pentatonic: [0, 2, 4, 7, 9],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
};

/** What notes a string can have: its scale, and whole octaves up or down from the instrument's middle. */
export interface Tuning {
  scale: ScaleId;
  octave: number;
}
export const DEFAULT_TUNING: Tuning = { scale: 'pentatonic', octave: 0 };

const inScale = (midi: number, scale: ScaleId) => SCALES[scale].includes(((midi % 12) + 12) % 12);

/**
 * The instrument's default 2-octave window: centred in its full range, then
 * moved up to the nearest scale note so it holds 11 pentatonic notes.
 * `octave` shifts it, kept inside the range (an instrument near its limit moves less than an octave).
 */
export function noteWindow(id: InstrumentId, { scale, octave }: Tuning = DEFAULT_TUNING): number[] {
  const [lo, hi] = instrument(id).range;
  const span = PITCH.windowSemitones;
  let low = lo + Math.floor((hi - lo - span) / 2) + 12 * octave;
  low = Math.max(lo, Math.min(hi - span, low));
  while (!inScale(low, scale) && low + span < hi) low++;
  while (!inScale(low, scale)) low--;
  const notes: number[] = [];
  for (let m = low; m <= low + span; m++) if (inScale(m, scale)) notes.push(m);
  return notes; // lowest first
}

/** Fractional step from the top note: 0 = shortest string (top note), n−1 = longest (bottom note). */
export function stepPosition(lengthPalms: number, notesInWindow: number): number {
  const t = (lengthPalms - PITCH.lMin) / (PITCH.lMax - PITCH.lMin);
  return Math.min(1, Math.max(0, t)) * (notesInWindow - 1);
}

/** Tracks the note of one string while it is stretched, with hysteresis. */
export class PitchTracker {
  private step: number | null = null;
  private readonly notes: number[];

  constructor(
    readonly instrument: InstrumentId,
    tuning: Tuning = DEFAULT_TUNING,
  ) {
    this.notes = noteWindow(instrument, tuning);
  }

  /**
   * Goes on from a string already made (re-tuning it): its note holds until the length really passes a boundary. A
   * note outside this instrument's window (its instrument was changed since) starts from the length instead.
   */
  resume(note: number): this {
    const i = this.notes.indexOf(note);
    if (i >= 0) this.step = this.notes.length - 1 - i;
    return this;
  }

  /** Feed the current length in palm lengths; returns the MIDI note. */
  update(lengthPalms: number): number {
    const n = this.notes.length;
    const p = stepPosition(lengthPalms, n);
    if (this.step === null || Math.abs(p - this.step) >= 0.5 + PITCH.hysteresis) this.step = Math.round(p);
    return this.notes[n - 1 - this.step]!;
  }

  get note(): number | null {
    return this.step === null ? null : this.notes[this.notes.length - 1 - this.step]!;
  }
}

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

/** MIDI note to a name like "A4" (middle C = C4). */
export function noteName(midi: number): string {
  return `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

export function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}
