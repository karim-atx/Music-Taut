/**
 * The string voices (PLAN.md, Sound design). Pure TypeScript with no Web Audio
 * calls: the AudioWorklet (string.worklet.ts) runs them through the mixer
 * (mixer.ts), and unit tests run them in Node.
 *
 * Plucked: Extended Karplus–Strong (Jaffe and Smith). A pluck one period long
 * circulates in a delay loop:
 *
 *   pick (impulse + noise) → [pick direction and strength: lowpass] → [pick-position comb]
 *        ↓
 *   loop: delay N → one-pole lowpass (high notes die first) → tuning allpass → loss ρ → back
 *
 * The lowpass is solved from the decay times wanted at the note and at 3 kHz,
 * and the allpass for the exact fractional delay left over at the note's
 * frequency, so notes are in tune to well under a cent.
 *
 * Held (Drone, bowing): SustainVoice, one period of the string's tone read at
 * the exact pitch.
 *
 * A voice writes to the stereo output and to `send`, the mono input of its
 * instrument's body and room.
 */
import type { Voicing } from './voicing';

/** Phase delay (samples) of the first-order allpass (C + z⁻¹)/(1 + C z⁻¹) at angular frequency w. */
export function allpassPhaseDelay(c: number, w: number): number {
  return (Math.atan2(Math.sin(w), c + Math.cos(w)) - Math.atan2(c * Math.sin(w), 1 + c * Math.cos(w))) / w;
}

/** The allpass coefficient whose phase delay at w is d samples (0 < d < 2). */
export function allpassFor(d: number, w: number): number {
  let lo = -0.999;
  let hi = 0.999;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    // Phase delay falls as C rises.
    if (allpassPhaseDelay(mid, w) > d) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** The one-pole lowpass (1 − a)/(1 − a z⁻¹) that is `ratio` times quieter at w2 than at w1 (0 ≤ a < 1). */
export function onePoleFor(ratio: number, w1: number, w2: number): number {
  const r2 = Math.min(0.999999, ratio * ratio);
  const b = (Math.cos(w1) - r2 * Math.cos(w2)) / (1 - r2);
  return Math.max(0, Math.min(0.95, b - Math.sqrt(Math.max(0, b * b - 1))));
}

/** Small deterministic noise source, so renders are repeatable. */
export class Noise {
  constructor(private s = 0x9e3779b9) {}
  next(): number {
    let x = this.s;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.s = x >>> 0;
    return (this.s / 4294967296) * 2 - 1;
  }
}

export interface PluckParams {
  freq: number;
  /** 0..1: volume and brightness. */
  strength: number;
  /** Where along the string, 0..1. */
  position: number;
  /** Which way the fingertip crossed: 1 or −1. */
  direction: number;
  /** Stereo position, −1 (left) … 1 (right). */
  pan: number;
  voicing: Voicing;
  /** Overrides the voicing's decay (used for the soft fret tick). */
  t60?: number;
  /** Extra level factor. */
  level?: number;
  /** Which string played it (for muting and stopping later). */
  stringId?: number;
  seed?: number;
  /** 'pure': a bell-like tone with a soft attack (Harmonic); 'drone': keeps sounding until stopped; 'bow': the same, following `speed`. Default 'string'. */
  voice?: 'string' | 'pure' | 'drone' | 'bow';
  /** Damps what the same string is still sounding, as a new pick stroke does. */
  damps?: boolean;
  /** Attack, ms, instead of the voicing's. */
  attackMs?: number;
}

/** A fade-out in progress: always from the level reached so far, so a second, quicker fade never jumps. */
class Fade {
  gain = 1;
  private step = 0;
  get active(): boolean {
    return this.step > 0;
  }
  start(samples: number): void {
    this.step = Math.max(this.step, this.gain / Math.max(1, samples));
  }
  next(): number {
    this.gain = Math.max(0, this.gain - this.step);
    return this.gain;
  }
}

export interface Voice {
  readonly voicing: Voicing;
  /** Running peak level, for choosing which voice to drop when full. */
  readonly level: number;
  readonly startedAt: number;
  readonly stringId: number | undefined;
  /** Keeps sounding until stopped. */
  readonly sustained: boolean;
  readonly fading: boolean;
  readonly done: boolean;
  fade(samples: number): void;
  render(left: Float32Array, right: Float32Array, send: Float32Array, from: number, to: number): void;
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const panGains = (pan: number): [number, number] => {
  const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
};
/** Coefficient of a one-pole lowpass y += k (x − y) at `freq`. */
const poleAt = (freq: number, sr: number) => 1 - Math.exp((-2 * Math.PI * Math.min(freq, 0.45 * sr)) / sr);

/** The frequency at which `Voicing.t60High` holds. */
const HIGH_HZ = 3000;

/** What the bass drive gives for silence. */
const DRIVE_REST = Math.tanh(0.35);

/** One delay loop: a single string. */
class Loop {
  readonly buf: Float32Array;
  readonly n: number;
  private w = 0;
  private readonly a: number;
  private readonly c: number;
  readonly rho: number;
  private lp = 0;
  private apIn = 0;
  private apOut = 0;

  constructor(freq: number, t60: number, t60High: number, sr: number) {
    const w0 = (2 * Math.PI * freq) / sr;
    const high = Math.min(0.4 * sr, Math.max(HIGH_HZ, 2.5 * freq));
    // Loss per trip around the loop, at the note and at `high`.
    const g0 = 10 ** (-3 / (freq * t60));
    const g1 = 10 ** (-3 / (freq * Math.min(t60, t60High)));
    const a = (this.a = onePoleFor(g1 / g0, w0, (2 * Math.PI * high) / sr));
    this.rho = Math.min(0.99997, (g0 * Math.sqrt(1 - 2 * a * Math.cos(w0) + a * a)) / (1 - a));
    // Loop delay = N (delay line) + the lowpass's delay at the note + d (allpass), with d in [0.5, 1.5).
    const period = sr / freq - Math.atan2(a * Math.sin(w0), 1 - a * Math.cos(w0)) / w0;
    this.n = Math.max(2, Math.floor(period - 0.5));
    this.c = allpassFor(period - this.n, w0);
    this.buf = new Float32Array(this.n);
  }

  /** One sample, with the loss of this moment (`loss` ≤ 1 on top of ρ). */
  next(loss: number): number {
    const v = this.buf[this.w]!;
    this.lp = (1 - this.a) * v + this.a * this.lp;
    const y = this.c * this.lp + this.apIn - this.c * this.apOut;
    this.apIn = this.lp;
    this.apOut = y;
    this.buf[this.w] = this.rho * loss * y;
    this.w = this.w + 1 === this.n ? 0 : this.w + 1;
    return v;
  }
}

/** A circular allpass (gain 1 at every harmonic) from `x` to `y`, d samples long. */
function spread(x: Float32Array, y: Float32Array, d: number): void {
  const n = x.length;
  y.fill(0);
  if (d >= n) return void y.set(x);
  for (let lap = 0; lap < 3; lap++) {
    for (let i = 0; i < n; i++) {
      const j = i >= d ? i - d : i - d + n;
      y[i] = -0.55 * x[i]! + x[j]! + 0.55 * y[j]!;
    }
  }
}

/**
 * Fills one period with the pluck: an impulse (the string let go) and noise
 * (nail or plectrum), darker when soft or on the back stroke, with the
 * harmonics that have a node at the pick point missing. Periodic, so it starts
 * the loop without a seam, and always the same energy for the same strength.
 */
function excite(buf: Float32Array, p: PluckParams, sr: number): void {
  const n = buf.length;
  const v = p.voicing;
  const s = clamp(p.strength, 0, 1);
  const noise = new Noise(p.seed ?? ((p.freq * 1000) | 0) + 1);
  const raw = new Float32Array(n);
  // Bright noise (differences), so chance never thins out the note's low harmonics.
  let last = noise.next();
  for (let i = 0; i < n; i++) {
    const x = noise.next();
    raw[i] = v.pick.noise * (x - last);
    last = x;
  }
  raw[0]! += (1 - v.pick.noise) * 0.6 * Math.sqrt(n);
  // Two one-pole lowpasses, run twice around so the end meets the start.
  const cut = v.pick.soft * (v.pick.hard / v.pick.soft) ** s * (p.direction < 0 ? 0.8 : 1);
  // The first falls gently from low down (a string let go is mostly its low harmonics), the second ends the brightness.
  const k1 = poleAt(Math.max(0.4 * cut, p.freq), sr);
  const k2 = poleAt(Math.max(1.8 * cut, 2 * p.freq), sr);
  let a = 0;
  let b = 0;
  for (let lap = 0; lap < 2; lap++) {
    for (let i = 0; i < n; i++) {
      a += k1 * (raw[i]! - a);
      b += k2 * (a - b);
      if (lap === 1) buf[i] = b;
    }
  }
  // The same tone with its harmonics spread over the period: a lower peak for the same loudness.
  spread(buf, raw, Math.round(0.213 * n) + 1);
  spread(raw, buf, Math.round(0.087 * n) + 1);
  raw.set(buf);
  const at = 2 * clamp(Math.min(p.position, 1 - p.position), 0, 0.5);
  const beta = v.reach[0] + (v.reach[1] - v.reach[0]) * at;
  const d = Math.max(1, Math.round(beta * n));
  let e = 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += raw[i]!;
  mean /= n;
  for (let i = 0; i < n; i++) {
    const x = raw[i]! - mean - 0.92 * (raw[i >= d ? i - d : i - d + n]! - mean);
    buf[i] = x;
    e += x * x;
  }
  const amp = (0.08 + 0.32 * s) / Math.sqrt(e / n + 1e-12);
  for (let i = 0; i < n; i++) buf[i]! *= amp;
}

/** Harmonic: a round start (first partial, a little of the next two) and no pick noise. */
function excitePure(buf: Float32Array, p: PluckParams): void {
  const n = buf.length;
  const s = clamp(p.strength, 0, 1);
  const amp = 0.12 + 0.4 * s;
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    buf[i] = amp * (Math.sin(a) + (0.08 + 0.1 * s) * Math.sin(2 * a) + 0.05 * s * Math.sin(3 * a));
  }
}

export class KsVoice implements Voice {
  readonly sustained = false;
  readonly voicing: Voicing;
  readonly startedAt: number;
  readonly stringId: number | undefined;
  level = 1;
  done = false;
  private readonly loop: Loop;
  private readonly twin: Loop | null = null;
  private readonly twinLevel: number = 0;
  /** Two-stage decay: extra loss per trip now, and how it fades per sample. */
  private early: number;
  private readonly earlyFade: number;
  private readonly buzz: number;
  private readonly drive: number;
  private readonly gain: number;
  private readonly gL: number;
  private readonly gR: number;
  private readonly fadeOut = new Fade();
  /** Attack: gain now, and its rise per sample. */
  private attack = 0;
  private readonly attackStep: number;
  private age = 0;
  // Jawari: slow level, DC blocker, and a resonance that sinks as the note rings.
  private env = 0;
  private hpX = 0;
  private hpY = 0;
  private lowS = 0;
  private bandS = 0;
  private sweep: number;
  private readonly sweepEnd: number;
  private readonly sweepFade: number;

  constructor(p: PluckParams, sr: number, startedAt = 0, light = false) {
    const v = (this.voicing = p.voicing);
    this.startedAt = startedAt;
    this.stringId = p.stringId;
    const pure = p.voice === 'pure';
    // Short strings ring a little shorter; a harmonic rings on like a bell.
    const t60 = p.t60 ?? v.t60 * clamp((261.6 / p.freq) ** 0.35, 0.6, 1.5) * (pure ? 1.3 : 1);
    const t60High = pure ? t60 * 0.5 : v.t60High * (0.8 + 0.4 * clamp(p.strength, 0, 1));
    const course = pure || light || p.t60 !== undefined ? undefined : v.course;
    // The two strings of a course sit either side of the note, the louder one closer.
    const below = course ? (course.cents * course.level) / (1 + course.level) : 0;
    this.loop = new Loop(p.freq * 2 ** (-below / 1200), t60, t60High, sr);
    if (pure) excitePure(this.loop.buf, p);
    else excite(this.loop.buf, p, sr);
    if (course) {
      this.twin = new Loop(p.freq * 2 ** ((course.cents - below) / 1200), t60, t60High, sr);
      this.twinLevel = course.level;
      excite(this.twin.buf, { ...p, seed: (p.seed ?? 1) + 101 }, sr);
    }
    // `loss` 1 = the first moments decay about ten times faster.
    this.early = pure ? 0 : v.early.loss * (1 - 10 ** (-3 / (p.freq * t60 * 0.1)));
    this.earlyFade = Math.exp(-1 / (v.early.seconds * sr));
    this.buzz = pure ? 0 : v.buzz;
    this.drive = pure ? 0 : v.drive;
    // A pure tone is equally loud on every instrument; `gain` evens out the plucked ones.
    this.gain = (pure ? 1.35 : v.gain) * (p.level ?? 1) * (course ? 0.8 : 1);
    [this.gL, this.gR] = panGains(p.pan);
    this.attackStep = 1 / Math.max(8, ((p.attackMs ?? (pure ? 12 : v.attackMs)) / 1000) * sr);
    this.sweep = 2 * Math.sin((Math.PI * Math.min(5200, sr / 7)) / sr);
    this.sweepEnd = 2 * Math.sin((Math.PI * 1700) / sr);
    this.sweepFade = Math.exp(-1 / (0.5 * sr));
  }

  /** Fades out over `samples`, then stops. */
  fade(samples: number): void {
    this.fadeOut.start(samples);
  }

  get fading(): boolean {
    return this.fadeOut.active;
  }

  /** Adds this voice into the buffers from `from` to `to`. */
  render(left: Float32Array, right: Float32Array, send: Float32Array, from: number, to: number): void {
    const { loop, twin, twinLevel, gain, drive, buzz } = this;
    const dryL = gain * this.voicing.dry * this.gL;
    const dryR = gain * this.voicing.dry * this.gR;
    let peak = 0;
    for (let i = from; i < to; i++) {
      const loss = 1 - this.early;
      this.early *= this.earlyFade;
      let out = loop.next(loss);
      if (twin) out += twinLevel * twin.next(loss);
      if (drive > 0) out = 0.8 * out + drive * 0.35 * (Math.tanh(4 * out + 0.35) - DRIVE_REST);
      if (buzz > 0) out += buzz * this.jawari(out);
      if (this.attack < 1) {
        this.attack = Math.min(1, this.attack + this.attackStep);
        out *= this.attack * this.attack * (3 - 2 * this.attack);
      }
      if (this.fadeOut.active) {
        const g = this.fadeOut.next();
        if (g === 0) {
          this.done = true;
          return;
        }
        out *= g;
      }
      left[i]! += out * dryL;
      right[i]! += out * dryR;
      send[i]! += out * gain;
      const a = Math.abs(out);
      if (a > peak) peak = a;
    }
    this.age += to - from;
    this.level = Math.max(peak * gain, this.level * 0.98);
    // Silent for good: stop.
    if (this.age > 4096 && this.level < 1e-4) this.done = true;
  }

  /**
   * The sitar's flat bridge: the string touches it at the top of each swing,
   * which makes a train of short buzzes at the note's own pitch, heard through
   * a resonance that sinks as the note rings. The touch follows the string's
   * level, so quiet tails buzz too.
   */
  private jawari(v: number): number {
    this.env = Math.max(Math.abs(v), this.env * 0.9997);
    const over = v - 0.35 * this.env;
    const touch = over > 0 ? over : 0;
    const hp = touch - this.hpX + 0.97 * this.hpY;
    this.hpX = touch;
    this.hpY = hp;
    this.sweep = this.sweepEnd + (this.sweep - this.sweepEnd) * this.sweepFade;
    this.lowS += this.sweep * this.bandS;
    this.bandS += this.sweep * (hp - this.lowS - 0.5 * this.bandS);
    return 0.7 * hp + 1.3 * this.bandS;
  }
}

const TABLE = 2048;
const SINE = Float32Array.from({ length: TABLE }, (_, i) => Math.sin((2 * Math.PI * i) / TABLE));
const tables = new Map<string, Float32Array>();

/** One period with harmonics falling as k^−tilt, plucked or bowed at `beta` (0: no notches), up to `count`; RMS 1. */
function toneTable(tilt: number, beta: number, count: number): Float32Array {
  const key = `${tilt}|${beta}|${count}`;
  let t = tables.get(key);
  if (!t) {
    t = new Float32Array(TABLE + 1);
    let sum = 0;
    for (let k = 1; k <= count; k++) {
      const a = k ** -tilt * (beta > 0 ? 0.15 + 0.85 * Math.abs(Math.sin(Math.PI * k * beta)) : 1);
      sum += (a * a) / 2;
      // A bow's harmonics line up (a sawtooth); a drone's are spread, for a rounder wave.
      const phase = beta > 0 ? (k * k * 331) % TABLE : 0;
      for (let i = 0; i < TABLE; i++) t[i]! += a * SINE[(k * i + phase) % TABLE]!;
    }
    const norm = 1 / Math.sqrt(sum);
    for (let i = 0; i < TABLE; i++) t[i]! *= norm;
    t[TABLE] = t[0]!;
    tables.set(key, t);
  }
  return t;
}

/** As many harmonics as fit under 0.42 × the sample rate, in steps of 4 so tables are shared. */
const harmonics = (freq: number, sr: number) => clamp(Math.floor((0.42 * sr) / freq / 4) * 4, 2, 48);

/**
 * A note that keeps sounding until `fade`: one period of the string's tone read
 * at the exact pitch, through a lowpass that opens and closes.
 * - Drone: swells in; a fainter copy a hair sharp and a slow swing of the
 *   brightness keep it alive. Softer than a pluck.
 * - Bow: the sawtooth of a bowed string with a little bow noise and, once it
 *   has settled, vibrato. Loudness and brightness follow `speed` smoothly.
 */
export class SustainVoice implements Voice {
  readonly sustained = true;
  readonly voicing: Voicing;
  readonly startedAt: number;
  readonly stringId: number | undefined;
  level = 1;
  done = false;
  readonly bowed: boolean;
  private readonly table: Float32Array;
  private p1 = 0;
  private p2 = 700;
  private readonly d1: number;
  private readonly d2: number;
  private readonly gain: number;
  private readonly gL: number;
  private readonly gR: number;
  private readonly fadeOut = new Fade();
  private swell = 0;
  private readonly swellStep: number;
  private readonly noise: Noise;
  private hiss = 0;
  private l1 = 0;
  private l2 = 0;
  private lfo = 0;
  /** Bow speed 0..1: wanted, and smoothed. */
  private target: number;
  private speed: number;
  /** Values that change slowly, worked out every 32 samples. */
  private tick = 0;
  private k = 0;
  private bend = 1;
  private amp = 0;
  private ampStep = 0;

  constructor(p: PluckParams, private readonly sr: number, startedAt = 0) {
    this.voicing = p.voicing;
    this.startedAt = startedAt;
    this.stringId = p.stringId;
    this.bowed = p.voice === 'bow';
    const s = clamp(p.strength, 0, 1);
    this.target = this.speed = s;
    const count = harmonics(p.freq, sr);
    this.table = this.bowed ? toneTable(1, 0, count) : toneTable(1.4, 0.18, Math.min(20, count));
    this.d1 = (p.freq / sr) * TABLE;
    this.d2 = this.d1 * 2 ** (3 / 1200);
    this.swellStep = 1 / ((this.bowed ? 0.09 : 0.45) * sr);
    this.gain = (this.bowed ? 0.2 : 0.12 * (0.6 + 0.4 * s)) * (p.level ?? 1);
    [this.gL, this.gR] = panGains(p.pan);
    this.noise = new Noise(p.seed ?? 12345);
  }

  /** Bow speed, 0..1. */
  setSpeed(speed: number): void {
    this.target = clamp(speed, 0, 1);
  }

  fade(samples: number): void {
    this.fadeOut.start(samples);
  }

  get fading(): boolean {
    return this.fadeOut.active;
  }

  /** The slow controls: brightness, loudness, vibrato. */
  private control(): void {
    const dt = 32 / this.sr;
    this.lfo += dt;
    this.speed += (this.target - this.speed) * (1 - Math.exp(-dt / 0.05));
    let amp: number;
    if (this.bowed) {
      this.k = poleAt(900 + 5200 * this.speed, this.sr);
      amp = 0.12 + 0.88 * this.speed ** 0.8;
      const settled = clamp((this.lfo - 0.35) / 0.6, 0, 1);
      this.bend = 2 ** ((6 * settled * Math.sin(2 * Math.PI * 5.4 * this.lfo)) / 1200);
    } else {
      const breath = Math.sin((2 * Math.PI * this.lfo) / 4.3);
      this.k = poleAt(1500 * 2 ** (0.5 * breath), this.sr);
      amp = 1 + 0.08 * breath;
    }
    this.ampStep = (amp - this.amp) / 32;
  }

  render(left: Float32Array, right: Float32Array, send: Float32Array, from: number, to: number): void {
    const t = this.table;
    const { gain } = this;
    const dryL = this.voicing.dry * this.gL;
    const dryR = this.voicing.dry * this.gR;
    for (let i = from; i < to; i++) {
      if (this.tick === 0) {
        this.control();
        this.tick = 32;
      }
      this.tick--;
      this.amp += this.ampStep;
      const j = this.p1 | 0;
      const a = t[j]!;
      let out = a + (this.p1 - j) * (t[j + 1]! - a);
      this.p1 += this.d1 * this.bend;
      if (this.p1 >= TABLE) this.p1 -= TABLE;
      if (this.bowed) {
        // Rosin: noise that comes with each slip of the string.
        this.hiss += 0.35 * (this.noise.next() - this.hiss);
        out += 0.16 * this.hiss * (0.4 + Math.abs(out));
      } else {
        const m = this.p2 | 0;
        const b = t[m]!;
        out += 0.3 * (b + (this.p2 - m) * (t[m + 1]! - b));
        this.p2 += this.d2;
        if (this.p2 >= TABLE) this.p2 -= TABLE;
      }
      this.l1 += this.k * (out - this.l1);
      this.l2 += this.k * (this.l1 - this.l2);
      out = this.l2 * this.amp * gain;
      if (this.swell < 1) {
        this.swell = Math.min(1, this.swell + this.swellStep);
        out *= this.swell * this.swell * (3 - 2 * this.swell);
      }
      if (this.fadeOut.active) {
        const g = this.fadeOut.next();
        if (g === 0) {
          this.done = true;
          return;
        }
        out *= g * g * (3 - 2 * g);
      }
      left[i]! += out * dryL;
      right[i]! += out * dryR;
      send[i]! += out;
    }
  }
}
