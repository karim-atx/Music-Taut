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
import { DEFAULT_SCALE, inScale, type ScaleId } from './scales';

export { SCALES, noteName, type ScaleId } from './scales';

export const PITCH = {
  /** Shortest and longest string, in palm lengths. */
  lMin: 1,
  lMax: 7,
  /** Past a note boundary by this share of a step before the note changes. */
  hysteresis: 0.3,
  /** Window size in semitones (2 octaves). */
  windowSemitones: 24,
};

/** An octave shift this instrument can take (Instrument.octaves): whole octaves only. */
export function clampOctave(id: InstrumentId, octave: number): number {
  const [lo, hi] = instrument(id).octaves;
  return Math.max(lo, Math.min(hi, Math.round(octave) || 0));
}

/**
 * The instrument's 2-octave window: centred in its full range, then moved up to the nearest scale note so it holds 11
 * pentatonic notes. `octave` moves the same notes up or down by whole octaves, as far as the instrument allows.
 */
export function noteWindow(id: InstrumentId, scale: ScaleId = DEFAULT_SCALE, octave = 0): number[] {
  const [lo, hi] = instrument(id).range;
  const span = PITCH.windowSemitones;
  let low = lo + Math.floor((hi - lo - span) / 2);
  while (!inScale(low, scale) && low + span < hi) low++;
  while (!inScale(low, scale)) low--;
  low += 12 * clampOctave(id, octave);
  const notes: number[] = [];
  // Half steps of a semitone: maqamat have quarter tones.
  for (let m = low; m <= low + span; m += 0.5) if (inScale(m, scale)) notes.push(m);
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
    scale: ScaleId = DEFAULT_SCALE,
    octave = 0,
  ) {
    this.notes = noteWindow(instrument, scale, octave);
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

  /** Feed the current length in palm lengths; returns the MIDI note (x.5: a quarter tone). */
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

export function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}
