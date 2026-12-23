/**
 * The few loose particles (PLAN.md, Visuals: Effects): sparks where a string is plucked, dust from a deleted one.
 * A fixed pool, nothing allocated while playing. Each particle's place is a plain function of time from where it
 * began in camera space, so any picture (the screen, a video being recorded) can draw the same moment.
 */
import type { InstrumentId } from '../model/instruments';
import type { Pt } from '../tracking/space';
import type { CanvasTheme } from './theme';

/** Never more than this many at once: the oldest go first. */
export const MAX_PARTICLES = 96;
/** Sparks from one pluck, soft to hard. */
export const SPARKS = { min: 3, max: 7 };
/** Dust from one deleted string: one for every so many CSS pixels, at most `max`. */
export const DUST = { everyPx: 18, max: 22 };

export interface Particle {
  kind: 'spark' | 'dust';
  /** Start: camera space, and time (ms; may still be to come). */
  x: number;
  y: number;
  t0: number;
  /** ms. */
  life: number;
  /** Speed at the start and pull downwards, CSS pixels per second (and per second²), on the screen. */
  vx: number;
  vy: number;
  g: number;
  size: number;
  colour: InstrumentId;
  /** Drawn white-hot in dark mode. */
  hot: boolean;
}

/** How quickly the air slows a particle, per second. */
const DRAG = 4;

/** Moved from the start after `age` ms, CSS pixels. */
export function drift(v: number, g: number, age: number): number {
  const s = age / 1000;
  return (v * (1 - Math.exp(-DRAG * s))) / DRAG + (g * s * s) / 2;
}

export class Particles {
  private readonly pool: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({ kind: 'spark', x: 0, y: 0, t0: -Infinity, life: 0, vx: 0, vy: 0, g: 0, size: 1, colour: 'guitar', hot: false }));
  private next = 0;
  private seed = 1;

  /** 0..1, repeatable. */
  private random(): number {
    this.seed = (this.seed + 0x6d2b79f5) >>> 0;
    let x = Math.imul(this.seed ^ (this.seed >>> 15), this.seed | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }

  private take(): Particle {
    const p = this.pool[this.next]!;
    this.next = (this.next + 1) % MAX_PARTICLES;
    return p;
  }

  private add(kind: Particle['kind'], at: Pt, t0: number, life: number, vx: number, vy: number, g: number, size: number, colour: InstrumentId, hot: boolean): void {
    const p = this.take();
    p.kind = kind;
    p.x = at.x;
    p.y = at.y;
    p.t0 = t0;
    p.life = life;
    p.vx = vx;
    p.vy = vy;
    p.g = g;
    p.size = size;
    p.colour = colour;
    p.hot = hot;
  }

  /** A few sparks at the pluck, flung the way the finger went (`across`: that way on the screen, length 1). */
  sparks(at: Pt, across: Pt, strength: number, colour: InstrumentId, t: number): void {
    const n = Math.round(SPARKS.min + (SPARKS.max - SPARKS.min) * strength);
    for (let i = 0; i < n; i++) {
      const out = (90 + 190 * this.random()) * (0.5 + 0.5 * strength) * (i % 3 === 2 ? -0.6 : 1);
      const side = (this.random() - 0.5) * 260;
      this.add('spark', at, t, 240 + 200 * this.random(), across.x * out - across.y * side, across.y * out + across.x * side, 260, 1.1 + 0.7 * this.random(), colour, i % 2 === 0);
    }
  }

  /** A string (camera space a–b, `lengthPx` CSS pixels on screen) coming apart. */
  dust(a: Pt, b: Pt, lengthPx: number, colour: InstrumentId, t: number): void {
    const n = Math.min(DUST.max, Math.max(4, Math.round(lengthPx / DUST.everyPx)));
    for (let i = 0; i < n; i++) {
      const k = (i + this.random()) / n;
      const at = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      this.add('dust', at, t + 160 * this.random(), 420 + 380 * this.random(), (this.random() - 0.5) * 110, (this.random() - 0.65) * 110, 70, 1.2 + 1.5 * this.random(), colour, i % 4 === 0);
    }
  }

  clear(): void {
    for (const p of this.pool) p.life = 0;
  }

  /** How many are in the air, or about to be. */
  count(t: number): number {
    let n = 0;
    for (const p of this.pool) if (p.life > 0 && t < p.t0 + p.life) n++;
    return n;
  }

  each(t: number, f: (p: Particle, age: number) => void): void {
    for (const p of this.pool) if (p.life > 0 && t >= p.t0 && t < p.t0 + p.life) f(p, t - p.t0);
  }
}

/**
 * Draws everything that flies free of the strings. Call it after drawStrings, on the screen and on a video being
 * recorded alike: `project` turns camera space into that canvas's pixels, `dpr` is its pixels per CSS pixel.
 * (The effects that belong to a string travel with it, as DrawableString.fx.)
 */
export function drawEffects(ctx: CanvasRenderingContext2D, particles: Particles, project: (p: Pt) => Pt, theme: CanvasTheme, dpr: number, now: number): void {
  if (particles.count(now) === 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  particles.each(now, (p, age) => {
    const u = age / p.life;
    const o = project(p);
    const x = o.x + drift(p.vx, 0, age) * dpr;
    const y = o.y + drift(p.vy, p.g, age) * dpr;
    const colour = p.hot && theme.mode === 'dark' ? '#FFF8E7' : theme.instrument[p.colour];
    ctx.globalAlpha = (1 - u) * (p.kind === 'dust' ? Math.min(1, u * 8) * 0.9 : 1);
    if (p.kind === 'spark') {
      // A short streak behind it.
      const back = Math.max(0, age - 26);
      ctx.strokeStyle = colour;
      ctx.lineWidth = p.size * (1 - 0.5 * u) * dpr;
      ctx.beginPath();
      ctx.moveTo(o.x + drift(p.vx, 0, back) * dpr, o.y + drift(p.vy, p.g, back) * dpr);
      ctx.lineTo(x, y);
      ctx.stroke();
    } else {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(x, y, p.size * (1 - 0.4 * u) * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  ctx.restore();
}
