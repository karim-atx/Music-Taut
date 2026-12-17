/**
 * Per-instrument settings for the string model (PLAN.md, Sound design:
 * Instrument voicing). Phase 1a: simple, clearly different settings; full
 * sound design is Phase 2.
 */
import type { InstrumentId } from '../model/instruments';

export interface Voicing {
  /** Time for the fundamental to fall by 60 dB, seconds. */
  t60: number;
  /** Loop filter side tap, 0..0.25: higher = darker, high harmonics die faster. */
  damping: number;
  /** Body resonance: centre frequency (Hz), Q and mix. */
  body: { freq: number; q: number; mix: number };
  /** Sitar-like bridge buzz, 0..1. */
  buzz: number;
  /** Extra upper harmonics so low notes are heard on small speakers, 0..1. */
  drive: number;
  /** Output level. */
  gain: number;
}

export const VOICING: Record<InstrumentId, Voicing> = {
  guitar: { t60: 3.5, damping: 0.16, body: { freq: 105, q: 1.2, mix: 0.35 }, buzz: 0, drive: 0, gain: 0.8 },
  violin: { t60: 0.9, damping: 0.21, body: { freq: 480, q: 1.5, mix: 0.45 }, buzz: 0, drive: 0, gain: 0.85 }, // pizzicato
  harp: { t60: 6.5, damping: 0.1, body: { freq: 220, q: 0.8, mix: 0.15 }, buzz: 0, drive: 0, gain: 0.7 },
  oud: { t60: 1.4, damping: 0.23, body: { freq: 260, q: 2, mix: 0.5 }, buzz: 0, drive: 0, gain: 0.9 }, // short and woody
  bass: { t60: 4, damping: 0.19, body: { freq: 90, q: 1, mix: 0.25 }, buzz: 0, drive: 0.35, gain: 0.95 },
  sitar: { t60: 4.5, damping: 0.06, body: { freq: 330, q: 1.5, mix: 0.2 }, buzz: 0.55, drive: 0, gain: 0.65 },
};

/** The soft fret tick while stretching and the twang when a string is pinned. */
export const TICK = { t60: 0.08, strength: 0.18, gain: 0.25 };
export const TWANG = { strength: 0.3 };
