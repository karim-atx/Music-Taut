/**
 * How a plucked string moves on screen (PLAN.md, Visuals: How a plucked
 * string moves). Pure.
 *
 *   y(x, t) = Σₙ₌₁⁶ Aₙ sin(nπx) cos(2π fₙ t) e^(−t/τ)
 *
 * Aₙ comes from where the string was plucked (an ideal plucked string:
 * Aₙ ∝ sin(nπβ)/n²), so a pluck near an end gives a kinked shape and one in
 * the middle a smooth arc. The height is the flick strength and τ follows the
 * instrument's decay, so the picture fades with the sound. Real string
 * frequencies are far too fast to see, so the motion is slowed down: the
 * visible frequency grows with the cube root of the note's, which keeps
 * higher strings shivering faster than lower ones.
 */

export const HARMONICS = 6;

/** Visible wobble frequency (Hz) for a note frequency. */
export function visibleFrequency(noteHz: number): number {
  return 4 * Math.cbrt(noteHz / 110);
}

/** Harmonic weights for a pluck at β (0..1), scaled so the shape peaks near 1 at the pluck point. */
export function harmonicWeights(beta: number): number[] {
  const b = Math.min(0.95, Math.max(0.05, beta));
  const out: number[] = [];
  for (let n = 1; n <= HARMONICS; n++) out.push((2 * Math.sin(n * Math.PI * b)) / (Math.PI * Math.PI * n * n * b * (1 - b)));
  return out;
}

interface Excitation {
  t0: number;
  amp: number;
  weights: number[];
}

export class Vibration {
  private list: Excitation[] = [];

  constructor(
    /** Visible frequency, Hz. */
    readonly freq: number,
    /** Amplitude e-folding time, seconds (from the instrument's 60 dB decay). */
    readonly tau: number,
  ) {}

  /** A pluck: strength 0..1 at position 0..1 along the string. */
  excite(t: number, strength: number, position: number): void {
    this.list.push({ t0: t, amp: strength, weights: harmonicWeights(position) });
    if (this.list.length > 4) this.list.shift();
  }

  /** Damps everything quickly (a switch or a clear). */
  stop(): void {
    this.list = [];
  }

  /** Overall amplitude at time t (ms), 0..~1: drives the bloom brightness. */
  amplitude(t: number): number {
    let a = 0;
    for (const e of this.list) {
      const s = (t - e.t0) / 1000;
      if (s >= 0) a += e.amp * Math.exp(-s / this.tau);
    }
    return Math.min(1, a);
  }

  /** Displacement at x (0..1 along the string) at time t (ms), in units of the strongest swing. */
  offset(x: number, t: number): number {
    let y = 0;
    for (const e of this.list) {
      const s = (t - e.t0) / 1000;
      if (s < 0) continue;
      const env = e.amp * Math.exp(-s / this.tau);
      if (env < 1e-3) continue;
      for (let n = 1; n <= HARMONICS; n++) {
        y += e.weights[n - 1]! * Math.sin(n * Math.PI * x) * Math.cos(2 * Math.PI * this.freq * n * s) * env;
      }
    }
    return y;
  }

  /** Forget plucks that have faded away. */
  prune(t: number): void {
    this.list = this.list.filter((e) => e.amp * Math.exp(-(t - e.t0) / 1000 / this.tau) > 1e-3);
  }
}

/** τ for an instrument's 60 dB decay time (amplitude e-folding). */
export function tauFromT60(t60: number): number {
  return t60 / Math.log(1000);
}
