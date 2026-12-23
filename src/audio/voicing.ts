/**
 * How each instrument sounds (PLAN.md, Sound design: Instrument voicing): the
 * settings of the string model (dsp.ts), the wooden body and the room (mixer.ts).
 */
import type { InstrumentId } from '../model/instruments';

/** The gain of everything at the default volume. */
export const MASTER = 0.5;

/** One resonance of the body: it adds `gain` × the string's sound around `freq` (Hz). */
export interface Mode {
  freq: number;
  q: number;
  gain: number;
}

export interface Voicing {
  /** Time for the fundamental to fall by 60 dB at middle C, seconds (higher notes a little shorter). */
  t60: number;
  /** The same around 3 kHz: how fast the brightness goes. */
  t60High: number;
  /** Two-stage decay: extra quick loss just after the pluck, 0..1, and how long it lasts (seconds). */
  early: { loss: number; seconds: number };
  /** The pluck: share of noise (nail, plectrum), brightness for a soft and a hard flick (Hz). */
  pick: { noise: number; soft: number; hard: number };
  /** Where the string is really plucked, as a share of its length: for a flick near an end, and in the middle. */
  reach: readonly [number, number];
  /** Attack, ms: a fingertip is rounder than a plectrum. */
  attackMs: number;
  /** A second string of the same course: detune in cents and level. */
  course?: { cents: number; level: number };
  /** Level of the string itself beside the body. */
  dry: number;
  body: readonly Mode[];
  /** Sitar-like bridge buzz (jawari), 0..1. */
  buzz: number;
  /** Extra upper harmonics so low notes are heard on small speakers, 0..1. */
  drive: number;
  /** Share sent to the room. */
  room: number;
  /** Output level of a pluck, set so all instruments are about equally loud. */
  gain: number;
}

export const VOICING: Record<InstrumentId, Voicing> = {
  // Steel strings on a spruce box: air and top modes, clear pick, long even ring.
  guitar: {
    t60: 4, t60High: 1, early: { loss: 0.5, seconds: 0.12 },
    pick: { noise: 0.4, soft: 900, hard: 5500 }, reach: [0.09, 0.34], attackMs: 1,
    dry: 0.75, body: [{ freq: 102, q: 7, gain: 0.7 }, { freq: 204, q: 10, gain: 0.6 }, { freq: 395, q: 9, gain: 0.4 }, { freq: 2300, q: 1.2, gain: 0.35 }],
    buzz: 0, drive: 0, room: 0.16, gain: 1.35,
  },
  // Pizzicato: a fingertip, a short note, and a lot of wood.
  violin: {
    t60: 1.7, t60High: 0.24, early: { loss: 0.3, seconds: 0.05 },
    pick: { noise: 0.25, soft: 700, hard: 3200 }, reach: [0.14, 0.42], attackMs: 2.5,
    dry: 0.6, body: [{ freq: 278, q: 9, gain: 0.8 }, { freq: 460, q: 10, gain: 0.8 }, { freq: 900, q: 4, gain: 0.7 }, { freq: 2600, q: 1.5, gain: 0.8 }],
    buzz: 0, drive: 0, room: 0.12, gain: 1.7,
  },
  // Soft fingers near the middle of open strings: round, clear, and ringing longest.
  harp: {
    t60: 7.5, t60High: 0.9, early: { loss: 0.25, seconds: 0.2 },
    pick: { noise: 0.08, soft: 800, hard: 4200 }, reach: [0.2, 0.48], attackMs: 2,
    dry: 0.95, body: [{ freq: 165, q: 4, gain: 0.35 }, { freq: 330, q: 5, gain: 0.25 }],
    buzz: 0, drive: 0, room: 0.3, gain: 0.84,
  },
  // Gut-like pairs of strings, a plectrum, a deep round-backed bowl: short and woody.
  oud: {
    t60: 2, t60High: 0.26, early: { loss: 0.35, seconds: 0.07 },
    pick: { noise: 0.55, soft: 1000, hard: 4400 }, reach: [0.1, 0.28], attackMs: 0.8,
    course: { cents: 4, level: 0.7 },
    dry: 0.7, body: [{ freq: 125, q: 6, gain: 0.8 }, { freq: 235, q: 6, gain: 0.8 }, { freq: 420, q: 5, gain: 0.6 }, { freq: 1000, q: 2, gain: 0.6 }],
    buzz: 0, drive: 0, room: 0.18, gain: 1.1,
  },
  // Round and even; the drive adds the harmonics a phone speaker can play.
  bass: {
    t60: 3.6, t60High: 0.35, early: { loss: 0.35, seconds: 0.15 },
    pick: { noise: 0.15, soft: 500, hard: 2600 }, reach: [0.12, 0.36], attackMs: 2.5,
    dry: 0.9, body: [{ freq: 85, q: 2, gain: 0.35 }, { freq: 700, q: 1, gain: 0.45 }],
    buzz: 0, drive: 0.7, room: 0.07, gain: 0.9,
  },
  // Plucked close to a flat bridge: thin, bright, buzzing, with strings underneath that ring along (the sharp modes at C, G, C).
  sitar: {
    t60: 4.5, t60High: 2, early: { loss: 0.4, seconds: 0.1 },
    pick: { noise: 0.5, soft: 1800, hard: 9000 }, reach: [0.05, 0.16], attackMs: 0.6,
    dry: 0.8, body: [{ freq: 245, q: 6, gain: 0.35 }, { freq: 1150, q: 2, gain: 0.4 }, { freq: 523.25, q: 260, gain: 0.35 }, { freq: 783.99, q: 380, gain: 0.35 }],
    buzz: 0.6, drive: 0, room: 0.2, gain: 0.8,
  },
};

/** 60 dB decay of a note, seconds: short strings ring a little shorter, a harmonic rings on like a bell. */
export function decayTime(v: Voicing, freq: number, pure = false): number {
  return v.t60 * Math.max(0.6, Math.min(1.5, (261.6 / freq) ** 0.35)) * (pure ? 1.3 : 1);
}

/** Two-stage decay: the extra loss per period just after the pluck (`early.loss` 1 = about ten times faster). */
export function earlyLoss(v: Voicing, freq: number, t60: number): number {
  return v.early.loss * (1 - 10 ** (-3 / (freq * t60 * 0.1)));
}

/** The soft fret tick while stretching and the twang when a string is pinned. */
export const TICK = { t60: 0.08, strength: 0.18, gain: 0.25 };
export const TWANG = { strength: 0.3 };
