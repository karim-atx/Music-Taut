/**
 * How a string moves on screen (PLAN.md, Visuals: How a plucked string moves).
 * Pure: everything is a function of time, so the screen and a video being
 * recorded can draw the same moment.
 *
 *   y(x, t) = Σₙ₌₁⁶ Aₙ sin(nπx) cos(2π fₙ t) e^(−t/τₙ)
 *
 * Aₙ comes from where the string was plucked (an ideal plucked string:
 * Aₙ ∝ sin(nπβ)/n²), so a pluck near an end gives a kinked shape and one in
 * the middle a smooth arc; the kink runs along the string and back. The height
 * is the flick strength. τₙ follows the instrument's voicing: a quick first
 * drop, then the long decay, the upper harmonics fading sooner, so a kink
 * softens into an arc as the tone does. Real string frequencies are far too
 * fast to see, so the motion is slowed down: the visible frequency grows with
 * the cube root of the note's, which keeps higher strings shivering faster
 * than lower ones.
 *
 * A string has up to three lines (chord, arpeggio, double), each with its own
 * motion. Besides being struck it can be held in motion (a drone, a bow).
 */

export const HARMONICS = 6;
export const MAX_LINES = 3;
/** Harmonics that would wobble faster than this (Hz) cannot be shown by a 60 Hz screen: they fade out before it. */
const FASTEST = 28;
/** Above this pitch (Hz) a harmonic fades as fast as the voicing's bright decay (dsp.ts). */
const HIGH_HZ = 3000;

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

/** τ for an instrument's 60 dB decay time (amplitude e-folding). */
export function tauFromT60(t60: number): number {
  return t60 / Math.log(1000);
}

/** One stroke on the string. Times in ms, decay times in seconds. */
export interface Strike {
  /** 0..1: how far the string swings. */
  strength: number;
  /** Where along the string, 0..1. */
  position: number;
  /** Only this line; without it, all of them. */
  line?: number;
  /** Which way it swings first: 1 or −1. */
  side?: number;
  /** The note's real frequency, for the visible wobble. Default: the string's. */
  hz?: number;
  tau?: number;
  /** Decay of the brightness (around 3 kHz). Default: `tau`. */
  tauHigh?: number;
  /** Quick first drop: how much in all (nepers) and how long it takes. */
  early?: { drop: number; seconds: number };
  /** The string gets there in this long. */
  attackMs?: number;
  /** Swings in just one harmonic (a string ringing along), or only in the even ones (still in the middle). */
  modes?: number | 'even';
  /** Ends what the string was still doing, as a new pick stroke does. Default true. */
  damps?: boolean;
  /** Lights the string up. False for the repeats of a tremolo: 14 a second must not flicker. Default true. */
  lights?: boolean;
  /** Decay of its light, when that is not the sound's own (tremolo: one long fade over all the strokes). */
  lightTau?: number;
}

interface Slot {
  used: boolean;
  t0: number;
  /** Damped from here on, over `fade` ms. */
  end: number;
  fade: number;
  line: number;
  amp: number;
  attack: number;
  /** Visible frequency of the first harmonic. */
  freq: number;
  drop: number;
  dropS: number;
  weights: Float64Array;
  rates: Float64Array;
  lights: boolean;
  lightRate: number;
  lit: boolean;
}

/** The light of one line. */
interface Light {
  t0: number;
  level: number;
  from: number;
  rate: number;
  drop: number;
  dropS: number;
  held: boolean;
  cut: number;
  cutMs: number;
}

/** Enough for a whole tremolo (21 strokes) and strings ringing along. */
const SLOTS = 28;
/** How a stroke ends when the next one takes over (the mixer fades the old note over 40 ms). */
const DAMP_MS = 40;
const LIGHT = {
  riseMs: 30,
  /** Flicks closer together than this do not flare one by one: the light stays up between them (comfort: under three flashes a second). */
  apartMs: 1000,
  holdS: 0.8,
  holdTau: 5,
  /** Loudness is heard, and light seen, less than linearly. */
  power: 0.6,
};

const sines = new Map<number, Float64Array>();
/** sin(nπ i/points) for every harmonic, one row after another. */
function sineTable(points: number): Float64Array {
  let s = sines.get(points);
  if (!s) {
    s = new Float64Array(HARMONICS * (points + 1));
    for (let n = 1; n <= HARMONICS; n++) for (let i = 0; i <= points; i++) s[(n - 1) * (points + 1) + i] = Math.sin((n * Math.PI * i) / points);
    sines.set(points, s);
  }
  return s;
}

/** Shared: the harmonics of the line being computed. */
const modal = new Float64Array(HARMONICS);

export class Vibration {
  private readonly slots: Slot[] = Array.from({ length: SLOTS }, () => ({
    used: false, t0: 0, end: Infinity, fade: DAMP_MS, line: -1, amp: 0, attack: 0, freq: 0, drop: 0, dropS: 1,
    weights: new Float64Array(HARMONICS), rates: new Float64Array(HARMONICS), lights: true, lightRate: 1, lit: false,
  }));
  private readonly lights: Light[] = Array.from({ length: MAX_LINES }, () => ({ t0: -Infinity, level: 0, from: 0, rate: 1, drop: 0, dropS: 1, held: false, cut: Infinity, cutMs: 1 }));
  /** Held in motion (drone, bow): the level it is going to, from where and since when. */
  private readonly held = { to: 0, from: 0, t0: 0, tau: 1 };

  constructor(
    /** Visible frequency, Hz. */
    readonly freq: number,
    /** Amplitude e-folding time, seconds (from the instrument's 60 dB decay). */
    readonly tau: number,
  ) {}

  /** A plain pluck: strength 0..1 at position 0..1 along the string. */
  excite(t: number, strength: number, position: number): void {
    this.strike(t, { strength, position });
  }

  /** A stroke at time t, which may still be to come (strummed and repeated notes). */
  strike(t: number, s: Strike): void {
    const line = s.line ?? -1;
    if (s.damps ?? true) for (const x of this.slots) if (x.used && x.t0 < t && x.end > t) this.end(x, t, DAMP_MS);
    // A free slot, or else the oldest stroke's.
    let slot = this.slots[0]!;
    for (const x of this.slots) {
      if (!x.used) {
        slot = x;
        break;
      }
      if (x.t0 < slot.t0) slot = x;
    }
    const tau = s.tau ?? this.tau;
    const tauHigh = Math.min(tau, s.tauHigh ?? tau);
    slot.used = true;
    slot.t0 = t;
    slot.end = Infinity;
    slot.line = line;
    slot.amp = s.strength * (s.side ?? 1);
    slot.attack = s.attackMs ?? 0;
    slot.freq = s.hz === undefined ? this.freq : visibleFrequency(s.hz);
    slot.drop = s.early?.drop ?? 0;
    slot.dropS = s.early?.seconds ?? 1;
    slot.lights = s.lights ?? true;
    slot.lightRate = 1 / (s.lightTau ?? tau);
    if (s.lightTau !== undefined) slot.drop = 0;
    slot.lit = false;
    const all = typeof s.modes === 'number' ? null : harmonicWeights(s.position);
    const top = s.hz === undefined ? 0 : (HIGH_HZ / s.hz) ** 2 - 1;
    for (let n = 1; n <= HARMONICS; n++) {
      let w = all ? all[n - 1]! : n === s.modes ? 1 : 0;
      if (s.modes === 'even') w = n === 2 ? 1 : n % 2 ? 0 : 0.5 / (n * n);
      // The lowest moving harmonic always shows.
      if (n > 1 && n !== s.modes && !(s.modes === 'even' && n === 2)) w *= Math.min(1, Math.max(0, (FASTEST - n * slot.freq) / 8));
      slot.weights[n - 1] = w;
      const high = top > 0 ? Math.min(1, (n * n - 1) / top) : n > 1 ? 1 : 0;
      slot.rates[n - 1] = 1 / tau + (1 / tauHigh - 1 / tau) * high;
    }
  }

  private end(x: Slot, t: number, ms: number): void {
    x.end = t;
    x.fade = ms;
  }

  /** Keeps the string moving at `level` (0..1) until told otherwise; `seconds`: how quickly it gets there. */
  hold(t: number, level: number, seconds = 0.2): void {
    if (this.held.to === level) return;
    this.held.from = this.holding(t);
    this.held.to = level;
    this.held.t0 = t;
    this.held.tau = seconds;
  }

  private holding(t: number): number {
    const h = this.held;
    return h.to + (h.from - h.to) * Math.exp(-Math.max(0, t - h.t0) / 1000 / h.tau);
  }

  /** Forgets the strokes still to come (a new flick replaces them). */
  cancel(t: number): void {
    for (const x of this.slots) {
      if (!x.used) continue;
      if (x.t0 > t) x.used = false;
      else if (x.end > t) x.end = Infinity;
    }
  }

  /** Comes to rest over `ms`, strokes still to come included (muted, changed). */
  damp(t: number, ms: number): void {
    this.advance(t);
    this.cancel(t);
    for (const x of this.slots) if (x.used && x.end > t) this.end(x, t, ms);
    this.hold(t, 0, ms / 3000);
    for (const l of this.lights) {
      if (l.cut <= t) continue;
      l.cut = t;
      l.cutMs = ms;
    }
  }

  /** Stands still at once. */
  stop(): void {
    for (const x of this.slots) x.used = false;
    for (const l of this.lights) {
      l.t0 = -Infinity;
      l.level = 0;
    }
    this.held.to = this.held.from = 0;
  }

  /** A stroke's level at time t, without its attack. */
  private envelope(x: Slot, t: number, rate: number): number {
    const s = (t - x.t0) / 1000;
    if (!x.used || s < 0) return 0;
    let e = Math.exp(-s * rate - (x.drop > 0 ? x.drop * (1 - Math.exp(-s / x.dropS)) : 0));
    if (t > x.end) e *= Math.max(0, 1 - (t - x.end) / x.fade);
    return e;
  }

  /** How far a line (without one: the liveliest) swings at time t (ms), 0..1. */
  amplitude(t: number, line?: number): number {
    let most = 0;
    for (let l = line ?? 0; l < (line === undefined ? MAX_LINES : line + 1); l++) {
      let a = this.holding(t);
      for (const x of this.slots) if (x.used && (x.line < 0 || x.line === l)) a += Math.abs(x.amp) * this.envelope(x, t, x.rates[0]!);
      if (a > most) most = a;
    }
    return Math.min(1, most);
  }

  /** How bright a line (without one: the brightest) glows at time t (ms), 0..1. Never flickers with repeated strokes. */
  glow(t: number, line?: number): number {
    this.advance(t);
    let most = 0;
    for (let l = line ?? 0; l < (line === undefined ? MAX_LINES : line + 1); l++) most = Math.max(most, this.light(this.lights[l]!, t));
    const held = this.holding(t);
    return Math.min(1, Math.max(most, held > 0 ? held ** LIGHT.power : 0));
  }

  private light(l: Light, t: number): number {
    const s = (t - l.t0) / 1000;
    if (s < 0 || l.level === 0) return 0;
    let v = l.level;
    if (l.held) v *= Math.exp(-Math.min(s, LIGHT.holdS) / LIGHT.holdTau - Math.max(0, s - LIGHT.holdS) * l.rate * LIGHT.power);
    else v *= Math.exp(-LIGHT.power * (s * l.rate + l.drop * (1 - Math.exp(-s / l.dropS))));
    const rise = Math.min(1, (s * 1000) / LIGHT.riseMs);
    v = l.from + (v - l.from) * rise;
    return t > l.cut ? v * Math.exp((-2 * (t - l.cut)) / l.cutMs) : v;
  }

  /** Lights the lines whose strokes have come. */
  private advance(t: number): void {
    for (const x of this.slots) {
      if (!x.used || x.lit || x.t0 > t) continue;
      x.lit = true;
      if (!x.lights) continue;
      for (let i = 0; i < MAX_LINES; i++) {
        if (x.line >= 0 && x.line !== i) continue;
        const l = this.lights[i]!;
        const now = this.light(l, x.t0);
        l.held = x.t0 - l.t0 < LIGHT.apartMs && now > 0.05;
        l.level = Math.max(now, Math.abs(x.amp) ** LIGHT.power);
        l.from = now;
        l.t0 = x.t0;
        l.rate = x.lightRate;
        l.drop = x.drop;
        l.dropS = x.dropS;
        l.cut = Infinity;
      }
    }
  }

  /** The harmonics of a line at time t, into `modal`. */
  private modes(t: number, line: number): void {
    modal.fill(0);
    for (const x of this.slots) {
      if (!x.used || (x.line >= 0 && x.line !== line)) continue;
      const s = (t - x.t0) / 1000;
      if (s < 0) continue;
      const attack = x.attack > 0 ? Math.min(1, (s * 1000) / x.attack) : 1;
      for (let n = 1; n <= HARMONICS; n++) {
        const w = x.weights[n - 1]!;
        if (w === 0) continue;
        modal[n - 1]! += attack * x.amp * w * Math.cos(2 * Math.PI * x.freq * n * s) * this.envelope(x, t, x.rates[n - 1]!);
      }
    }
    const held = this.holding(t);
    if (held > 1e-3) {
      const w = (2 * Math.PI * this.freq * t) / 1000;
      modal[0]! += 0.8 * held * Math.sin(w);
      modal[1]! += 0.35 * held * Math.sin(2 * w + 1);
    }
  }

  /** Displacement at x (0..1 along the string) at time t (ms), in units of the strongest swing. */
  offset(x: number, t: number, line = 0): number {
    this.modes(t, line);
    let y = 0;
    for (let n = 1; n <= HARMONICS; n++) y += modal[n - 1]! * Math.sin(n * Math.PI * x);
    return y;
  }

  /** The displacement at `points + 1` even steps along the string, into `out`. */
  sample(t: number, line: number, points: number, out: Float64Array): void {
    this.modes(t, line);
    const table = sineTable(points);
    for (let i = 0; i <= points; i++) out[i] = 0;
    for (let n = 0; n < HARMONICS; n++) {
      const m = modal[n]!;
      if (Math.abs(m) < 1e-4) continue;
      const row = n * (points + 1);
      for (let i = 0; i <= points; i++) out[i]! += m * table[row + i]!;
    }
  }

  /** Forget strokes that have faded away. */
  prune(t: number): void {
    this.advance(t);
    for (const x of this.slots) if (x.used && t > x.t0 && (t > x.end + x.fade || Math.abs(x.amp) * this.envelope(x, t, x.rates[0]!) < 1e-3)) x.used = false;
  }
}
