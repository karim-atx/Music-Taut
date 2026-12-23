/**
 * Extended Karplus–Strong string model (Jaffe and Smith; PLAN.md, Sound
 * design: How the sound is made). Pure TypeScript with no Web Audio calls:
 * the AudioWorklet (string.worklet.ts) runs it, and unit tests run it in
 * Node to check tuning and levels.
 *
 * A burst of noise one period long circulates in a delay loop:
 *
 *   excitation → [pick-direction lowpass] → [dynamic-level lowpass] → [pick-position comb]
 *        ↓
 *   loop: delay N → damping filter (3-tap, linear phase, delay 1) → tuning allpass → loss ρ → back
 *
 * The damping filter has an exact delay of one sample at every frequency, so
 * every harmonic stays in tune; the allpass is solved for the exact
 * fractional delay at the note's frequency, so notes are in tune to well
 * under a cent at any pitch.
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
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    // Phase delay falls as C rises.
    if (allpassPhaseDelay(mid, w) > d) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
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

/** RBJ band-pass biquad (constant 0 dB peak gain). */
class BandPass {
  private b0: number;
  private b2: number;
  private a1: number;
  private a2: number;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  constructor(freq: number, q: number, sr: number) {
    const w = (2 * Math.PI * Math.min(freq, sr * 0.45)) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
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
  /** 'pure': a bell-like tone with a soft attack (Harmonic); 'drone': keeps sounding until stopped. Default 'string'. */
  voice?: 'string' | 'pure' | 'drone';
  /** Damps what the same string is still sounding, as a new pick stroke does. */
  damps?: boolean;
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
  /** Running peak level, for choosing which voice to drop when full. */
  readonly level: number;
  readonly startedAt: number;
  readonly stringId: number | undefined;
  /** Keeps sounding until stopped. */
  readonly sustained: boolean;
  readonly fading: boolean;
  readonly done: boolean;
  fade(samples: number): void;
  render(left: Float32Array, right: Float32Array, from: number, to: number): void;
}

export class KsVoice implements Voice {
  readonly sustained = false;
  private readonly buf: Float32Array;
  private readonly n: number;
  private w = 0;
  private readonly g0: number;
  private readonly g1: number;
  private readonly c: number;
  private readonly rho: number;
  private v1 = 0;
  private v2 = 0;
  private apIn = 0;
  private apOut = 0;
  private readonly body: BandPass;
  private readonly bodyMix: number;
  private readonly buzz: number;
  private readonly drive: number;
  private readonly gain: number;
  private dcX = 0;
  private dcY = 0;
  /** Running peak level, for choosing which voice to drop when full. */
  level = 1;
  readonly startedAt: number;
  readonly stringId: number | undefined;
  readonly panL: number;
  readonly panR: number;
  private readonly fadeOut = new Fade();
  /** Soft attack: gain now, and its rise per sample. */
  private attack = 1;
  private attackStep = 0;
  private age = 0;
  done = false;

  constructor(p: PluckParams, sr: number, startedAt = 0) {
    this.startedAt = startedAt;
    this.stringId = p.stringId;
    const v = p.voicing;
    const period = sr / p.freq;
    // Loop delay = N (delay line) + 1 (damping filter) + d (allpass), with d in [0.5, 1.5).
    this.n = Math.max(2, Math.floor(period - 1.5));
    const d = period - 1 - this.n;
    const w0 = (2 * Math.PI * p.freq) / sr;
    this.c = allpassFor(d, w0);
    // Brighter with a harder flick: less damping (dynamic level).
    this.g1 = Math.max(0, Math.min(0.249, v.damping * (1.15 - 0.3 * p.strength)));
    this.g0 = 1 - 2 * this.g1;
    const h0 = Math.abs(this.g0 + 2 * this.g1 * Math.cos(w0));
    const t60 = p.t60 ?? v.t60;
    this.rho = Math.min(0.99995, 10 ** (-3 / (p.freq * t60)) / h0);
    this.buf = new Float32Array(this.n);
    this.body = new BandPass(v.body.freq, v.body.q, sr);
    this.bodyMix = v.body.mix;
    this.buzz = v.buzz;
    this.drive = v.drive;
    this.gain = v.gain * (p.level ?? 1);
    const angle = ((Math.max(-1, Math.min(1, p.pan)) + 1) * Math.PI) / 4;
    this.panL = Math.cos(angle);
    this.panR = Math.sin(angle);
    if (p.voice === 'pure') this.excitePure(p, sr);
    else this.excite(p);
  }

  /** Harmonic: a round start (first partial, a little of the next two) and no pick noise. */
  private excitePure(p: PluckParams, sr: number): void {
    const n = this.n;
    const s = Math.max(0, Math.min(1, p.strength));
    const amp = 0.15 + 0.85 * s;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      this.buf[i] = amp * (0.8 * Math.sin(a) + (0.08 + 0.1 * s) * Math.sin(2 * a) + 0.05 * s * Math.sin(3 * a));
    }
    this.attack = 0;
    this.attackStep = 1 / (0.012 * sr);
  }

  private excite(p: PluckParams): void {
    const noise = new Noise(p.seed ?? ((p.freq * 1000) | 0) + 1);
    const n = this.n;
    const s = Math.max(0, Math.min(1, p.strength));
    // Pick direction: an up-stroke is a little softer (one-pole lowpass).
    const pd = p.direction < 0 ? 0.5 : 0.1;
    // Dynamic level: soft flicks are darker (one-pole lowpass).
    const dl = 0.15 + 0.8 * s;
    const raw = new Float32Array(n);
    let a = 0;
    let b = 0;
    let mean = 0;
    for (let i = 0; i < n; i++) {
      a = (1 - pd) * noise.next() + pd * a;
      b = b + dl * (a - b);
      raw[i] = b;
      mean += b;
    }
    mean /= n;
    // Pick position: comb filter, a notch at harmonics with a node at the pick point.
    const beta = Math.max(0.05, Math.min(0.5, Math.min(p.position, 1 - p.position)));
    const k = Math.max(1, Math.round(beta * n));
    let peak = 1e-9;
    for (let i = 0; i < n; i++) {
      const x = raw[i]! - mean - (i >= k ? raw[i - k]! - mean : 0);
      this.buf[i] = x;
      peak = Math.max(peak, Math.abs(x));
    }
    const amp = (0.15 + 0.85 * s) / peak;
    for (let i = 0; i < n; i++) this.buf[i]! *= amp;
  }

  /** Fades out over `samples`, then stops. */
  fade(samples: number): void {
    this.fadeOut.start(samples);
  }

  get fading(): boolean {
    return this.fadeOut.active;
  }

  /** Adds this voice into the stereo buffers from `from` to `to`. */
  render(left: Float32Array, right: Float32Array, from: number, to: number): void {
    const buf = this.buf;
    const n = this.n;
    let peak = 0;
    for (let i = from; i < to; i++) {
      const v = buf[this.w]!;
      // Damping filter: g1·v[n] + g0·v[n−1] + g1·v[n−2] (linear phase, delay 1).
      const u = this.g1 * v + this.g0 * this.v1 + this.g1 * this.v2;
      this.v2 = this.v1;
      this.v1 = v;
      // Tuning allpass.
      const y = this.c * u + this.apIn - this.c * this.apOut;
      this.apIn = u;
      this.apOut = y;
      buf[this.w] = this.rho * y;
      this.w = this.w + 1 === n ? 0 : this.w + 1;

      let out = v;
      if (this.drive > 0) out += this.drive * Math.tanh(3 * v);
      if (this.buzz > 0) {
        // Bridge buzz: a rectified copy adds a bright, sitar-like edge without touching the pitch.
        const r = Math.abs(v) - 0.5 * v * v;
        const dc = r - this.dcX + 0.995 * this.dcY;
        this.dcX = r;
        this.dcY = dc;
        out += this.buzz * 1.6 * dc;
      }
      out += this.bodyMix * 3 * this.body.run(out);
      out *= this.gain;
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
      left[i]! += out * this.panL;
      right[i]! += out * this.panR;
      const a = Math.abs(out);
      if (a > peak) peak = a;
    }
    this.age += to - from;
    this.level = Math.max(peak, this.level * 0.98);
    // Silent for good: stop.
    if (this.age > 4096 && this.level < 1e-4) this.done = true;
  }
}

const TABLE = 2048;

/**
 * A note that keeps sounding (Drone): one period of the string's tone in a
 * table, read at the exact pitch, with a fainter copy a hair sharp so the
 * level breathes slowly. It swells in and never stops by itself: `fade` ends it.
 */
export class SustainVoice implements Voice {
  readonly sustained = true;
  readonly startedAt: number;
  readonly stringId: number | undefined;
  level = 1;
  done = false;
  private readonly table = new Float32Array(TABLE + 1);
  private p1 = 0;
  private p2 = 0;
  private readonly d1: number;
  private readonly d2: number;
  private readonly fadeOut = new Fade();
  private swell = 0;
  private readonly swellStep: number;
  private readonly gL: number;
  private readonly gR: number;
  private readonly body: BandPass;
  private readonly bodyMix: number;

  constructor(p: PluckParams, sr: number, startedAt = 0) {
    this.startedAt = startedAt;
    this.stringId = p.stringId;
    const v = p.voicing;
    const s = Math.max(0, Math.min(1, p.strength));
    const beta = Math.max(0.08, Math.min(0.5, Math.min(p.position, 1 - p.position)));
    let sum = 0;
    for (let k = 1; k <= 16 && k * p.freq < 0.4 * sr; k++) {
      const a = Math.abs(Math.sin(Math.PI * k * beta)) * k ** -(1.6 - 0.4 * s) + (k === 1 ? 0.3 : 0);
      sum += a * a;
      for (let i = 0; i <= TABLE; i++) this.table[i]! += a * Math.sin((2 * Math.PI * k * i) / TABLE + k * k);
    }
    // Same level whatever the tone.
    const norm = 1 / Math.sqrt(sum / 2);
    for (let i = 0; i <= TABLE; i++) this.table[i]! *= norm;
    this.d1 = (p.freq / sr) * TABLE;
    this.d2 = this.d1 * 2 ** (3 / 1200);
    this.swellStep = 1 / (0.45 * sr);
    this.body = new BandPass(v.body.freq, v.body.q, sr);
    this.bodyMix = v.body.mix;
    const gain = 0.1 * v.gain * (0.6 + 0.4 * s) * (p.level ?? 1);
    const angle = ((Math.max(-1, Math.min(1, p.pan)) + 1) * Math.PI) / 4;
    this.gL = gain * Math.cos(angle);
    this.gR = gain * Math.sin(angle);
  }

  fade(samples: number): void {
    this.fadeOut.start(samples);
  }

  get fading(): boolean {
    return this.fadeOut.active;
  }

  private read(p: number): number {
    const i = p | 0;
    const a = this.table[i]!;
    return a + (p - i) * (this.table[i + 1]! - a);
  }

  render(left: Float32Array, right: Float32Array, from: number, to: number): void {
    for (let i = from; i < to; i++) {
      let out = this.read(this.p1) + 0.3 * this.read(this.p2);
      this.p1 += this.d1;
      if (this.p1 >= TABLE) this.p1 -= TABLE;
      this.p2 += this.d2;
      if (this.p2 >= TABLE) this.p2 -= TABLE;
      out += this.bodyMix * this.body.run(out);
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
        out *= g;
      }
      left[i]! += out * this.gL;
      right[i]! += out * this.gR;
    }
  }
}

/**
 * Peak limiter on the master output: never lets a sample past the ceiling
 * (−1 dBFS), attacks instantly and recovers over ~150 ms.
 */
export class Limiter {
  private gain = 1;
  private readonly release: number;
  constructor(
    sr: number,
    readonly ceiling = 10 ** (-1 / 20),
  ) {
    this.release = 1 - Math.exp(-1 / (0.15 * sr));
  }
  run(left: Float32Array, right: Float32Array, from: number, to: number): void {
    for (let i = from; i < to; i++) {
      const peak = Math.max(Math.abs(left[i]!), Math.abs(right[i]!));
      this.gain += (1 - this.gain) * this.release;
      if (peak * this.gain > this.ceiling) this.gain = this.ceiling / peak;
      left[i]! *= this.gain;
      right[i]! *= this.gain;
    }
  }
}

export const MAX_VOICES = 32;

/** All playing voices, notes waiting for their time, the 32-voice cap and the limiter. */
export class Mixer {
  private voices: Voice[] = [];
  /** Notes still to come (chord, arpeggio, tremolo), soonest first. */
  private queue: { at: number; p: PluckParams }[] = [];
  private readonly limiter: Limiter;
  private clock = 0;
  private serial = 0;
  master = 0.5;

  constructor(readonly sampleRate: number) {
    this.limiter = new Limiter(sampleRate);
  }

  /** Samples rendered so far. */
  get time(): number {
    return this.clock;
  }

  get active(): number {
    return this.voices.filter((v) => !v.fading).length;
  }

  /** Notes waiting for their time. */
  get pending(): number {
    return this.queue.length;
  }

  /** The strings with a held note (Drone) sounding. */
  sustained(): number[] {
    return this.voices.filter((v) => v.sustained && !v.fading && v.stringId !== undefined).map((v) => v.stringId!);
  }

  /** Plays a note now, or `delay` seconds from now, to the sample. */
  pluck(p: PluckParams, delay = 0): void {
    if (delay <= 0) return this.start(p, this.clock);
    const at = this.clock + Math.round(delay * this.sampleRate);
    let i = this.queue.length;
    while (i > 0 && this.queue[i - 1]!.at > at) i--;
    this.queue.splice(i, 0, { at, p });
  }

  /** Forgets a string's notes that have not sounded yet (all strings' without an id). */
  cancel(stringId?: number): void {
    this.queue = stringId === undefined ? [] : this.queue.filter((q) => q.p.stringId !== stringId);
  }

  private start(p: PluckParams, at: number): void {
    if (p.damps && p.stringId !== undefined) for (const v of this.voices) if (v.stringId === p.stringId) v.fade(Math.round(0.04 * this.sampleRate));
    // Full: drop the quietest, oldest note first (a very short fade, no click). A held note only when nothing else is left.
    const live = this.voices.filter((v) => !v.fading);
    if (live.length >= MAX_VOICES) {
      const plucked = live.filter((v) => !v.sustained);
      const victim = (plucked.length ? plucked : live).reduce((q, v) => (v.level < q.level || (v.level === q.level && v.startedAt < q.startedAt) ? v : q));
      victim.fade(Math.round(0.005 * this.sampleRate));
    }
    // A new burst of noise each time, or fast repeats sound like a machine.
    const q: PluckParams = p.seed === undefined ? { ...p, seed: ((p.freq * 1000) | 0) + 1 + 7919 * this.serial++ } : p;
    this.voices.push(q.voice === 'drone' ? new SustainVoice(q, this.sampleRate, at) : new KsVoice(q, this.sampleRate, at));
  }

  /** Fades every voice (or only one string's) over `ms` and forgets its notes to come. */
  stop(ms: number, stringId?: number): void {
    this.cancel(stringId);
    for (const v of this.voices) if (stringId === undefined || v.stringId === stringId) v.fade(Math.round((ms / 1000) * this.sampleRate));
  }

  render(left: Float32Array, right: Float32Array): void {
    const n = left.length;
    left.fill(0);
    right.fill(0);
    // Up to each waiting note's exact sample, then start it.
    let from = 0;
    while (from < n) {
      while (this.queue.length && this.queue[0]!.at <= this.clock + from) this.start(this.queue.shift()!.p, this.clock + from);
      const to = this.queue.length ? Math.min(n, this.queue[0]!.at - this.clock) : n;
      for (const v of this.voices) if (!v.done) v.render(left, right, from, to);
      from = to;
    }
    if (this.voices.some((v) => v.done)) this.voices = this.voices.filter((v) => !v.done);
    if (this.master !== 1) {
      for (let i = 0; i < n; i++) {
        left[i]! *= this.master;
        right[i]! *= this.master;
      }
    }
    this.limiter.run(left, right, 0, n);
    this.clock += n;
  }
}
