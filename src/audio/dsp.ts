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
}

export class KsVoice {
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
  private fadeLeft = -1;
  private fadeTotal = 1;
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
    this.excite(p);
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
    if (this.fadeLeft >= 0 && this.fadeLeft < samples) return;
    this.fadeLeft = this.fadeTotal = Math.max(1, samples);
  }

  get fading(): boolean {
    return this.fadeLeft >= 0;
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
      if (this.fadeLeft >= 0) {
        out *= this.fadeLeft / this.fadeTotal;
        if (this.fadeLeft-- <= 0) {
          this.done = true;
          return;
        }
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

/** All playing voices, the 32-voice cap and the limiter. */
export class Mixer {
  private voices: KsVoice[] = [];
  private readonly limiter: Limiter;
  private clock = 0;
  master = 0.5;

  constructor(readonly sampleRate: number) {
    this.limiter = new Limiter(sampleRate);
  }

  get active(): number {
    return this.voices.filter((v) => !v.fading).length;
  }

  pluck(p: PluckParams): void {
    // Full: drop the quietest, oldest note first (a very short fade, no click).
    const live = this.voices.filter((v) => !v.fading);
    if (live.length >= MAX_VOICES) {
      const victim = live.reduce((q, v) => (v.level < q.level || (v.level === q.level && v.startedAt < q.startedAt) ? v : q));
      victim.fade(Math.round(0.005 * this.sampleRate));
    }
    this.voices.push(new KsVoice(p, this.sampleRate, this.clock));
  }

  /** Fades every voice (or only one string's) over `ms`. */
  stop(ms: number, stringId?: number): void {
    for (const v of this.voices) if (stringId === undefined || v.stringId === stringId) v.fade(Math.round((ms / 1000) * this.sampleRate));
  }

  render(left: Float32Array, right: Float32Array): void {
    const n = left.length;
    left.fill(0);
    right.fill(0);
    for (const v of this.voices) v.render(left, right, 0, n);
    this.voices = this.voices.filter((v) => !v.done);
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
