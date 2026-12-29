/**
 * The ending of every video: two hands pull out a string, the six strings sing, and they fold into the Taut logo
 * with the address. Drawn for the video's own size, so upright and sideways videos each get their own layout, never a
 * stretched one. `src/record/index.ts` films it straight after the recording; the music is outro.mp3, made with the
 * app's own strings and timed to `T`.
 *
 * No canvas filters: iPhones have none. The glow is rings of strokes that add up to the same falloff.
 */
import { HAND_BOX, HAND_COLOURS, HAND_PINCH, HAND_SHAPES, SLEEVE_LINES } from './outroHands';
import type { VideoSize } from './layout';

export const OUTRO_MS = 6900;
/** The last picture of the recording fades over the first moments. */
const FADE_S = 0.2;

const INK = '#1D1B3A';
const NIGHT = '#15132B';
const PAPER = '#FFF4E2';
const GOLD = '#FFC247';
const CORAL = '#FF6B5B';
const CORE = '#FFF8E7';
export const OUTRO_FONT = "'Space Grotesk'";

/** When things happen, seconds (the music follows them). */
const T = { in: 0.02, stretch: 0.3, tug: 1.0, strips: 1.12, gap: 0.13, strum: 2.18, fold: 2.78, hit: 3.08, tag: 3.62, pill: 3.95, heads: 4.3, last: 5.05 };

/** Each singer: its face's outline, its colour and its panel's. */
const SINGERS = [
  { shape: 'M-20-40H20Q44-40 44-16V16Q44 40 20 40H-20Q-44 40-44 16V-16Q-44-40-20-40Z', colour: '#3DF29F', panel: '#FF8FB8', inset: false },
  { shape: 'M0-50C30-44 44-8 40 16 36 44-36 44-40 16-44-8-30-44 0-50Z', colour: '#A98BFF', panel: '#FFC93C', inset: false },
  { shape: 'M43 0A43 43 0 1 1-43 0 43 43 0 1 1 43 0Z', colour: '#FFC247', panel: '#22C3A6', inset: false },
  { shape: 'M0-48 13-31 34-34 34-13 48 0 34 13 34 34 13 31 0 48-13 31-34 34-34 13-48 0-34-13-34-34-13-31Z', colour: '#FF7A3D', panel: '#A995FF', inset: false },
  { shape: 'M0-50 46 0 0 50-46 0Z', colour: '#FF4F7B', panel: '#7FDFF7', inset: false },
  { shape: 'M0-50 48 36H-48Z', colour: '#5CE1FF', panel: '#FF7A5C', inset: true },
] as const;
const LETTERS = ['M26 20V84Q26 104 46 104', 'M111 78A25 25 0 1 1 111 77.9M111 53V104', 'M141 53V78A25 25 0 0 0 191 78V53M191 78V104', 'M222 20V84Q222 104 242 104'];
const CONFETTI = ['#22C3A6', '#FFC93C', CORAL, '#9E8DFC', '#3D5AFE', '#FF8FB8'] as const;

const TURN = Math.PI * 2;
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
/** How far t is from a to b, 0..1. */
const part = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const easeOut = (v: number) => 1 - (1 - v) ** 3;
const easeIn = (v: number) => v * v * v;
const easeBoth = (v: number) => (v < 0.5 ? 4 * v ** 3 : 1 - (-2 * v + 2) ** 3 / 2);
/** Goes a little too far, then back. */
const pop = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : 1 + 2.9 * (v - 1) ** 3 + 1.9 * (v - 1) ** 2);

type P = readonly [number, number];
interface Piece {
  x: number;
  y: number;
  kind: number;
  colour: string;
  turn: number;
  size: number;
}
interface Burst {
  angle: number;
  speed: number;
  turn: number;
  spin: number;
  kind: number;
  colour: string;
  size: number;
}

/** A string between two points, moved sideways by `amp` along it. */
function wave(from: P, to: P, amp: (k: number) => number): P[] {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  const nx = -(to[1] - from[1]) / len;
  const ny = (to[0] - from[0]) / len;
  return Array.from({ length: 41 }, (_, i) => {
    const k = i / 40;
    const a = amp(k);
    return [mix(from[0], to[0], k) + nx * a, mix(from[1], to[1], k) + ny * a] as const;
  });
}

/** A plucked string's swing from `t0` on. */
const swing = (t: number, t0: number, height: number, hz: number, fade: number) => (k: number) =>
  t < t0 ? 0 : height * Math.exp(-(t - t0) / fade) * (Math.sin(Math.PI * k) * Math.cos(TURN * hz * (t - t0)) + 0.35 * Math.sin(TURN * k) * Math.cos(TURN * hz * 2.02 * (t - t0)));

/** The share of a blurred line's colour at `r` from its middle (line half as wide as `half`, blurred by `sigma`). */
function blurred(r: number, half: number, sigma: number): number {
  const cdf = (x: number) => 1 / (1 + Math.exp(-1.702 * x));
  return cdf((half - r) / sigma) - cdf((-half - r) / sigma);
}
const RINGS = 24;
/** The glow is drawn this many times smaller and enlarged: a sixteenth of the work, and smoother. */
const GLOW_SHRINK = 4;
const GLOW_REACH = 7.5;

export class Outro {
  private readonly w: number;
  private readonly h: number;
  private readonly upright: boolean;
  /** Pixels per unit of a picture 1080 across its short side. */
  private readonly u: number;
  private readonly logo: { scale: number; x: number; y: number; words: number; address: number; heads: number };
  private readonly pieces: Piece[];
  private readonly bursts: Burst[];
  private readonly hands: { left: HTMLCanvasElement; right: HTMLCanvasElement };
  private readonly handWidth: number;
  private readonly glow: CanvasRenderingContext2D;

  /** `last`: the recording's last picture, to fade from. */
  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly last: CanvasImageSource | null = null,
  ) {
    const { width: w, height: h }: VideoSize = ctx.canvas;
    this.w = w;
    this.h = h;
    this.upright = h > w;
    this.u = Math.min(w, h) / 1080;
    const up = this.upright;
    const scale = up ? (w * 0.78) / 250 : (h * 0.4) / 120;
    this.logo = { scale, x: w / 2 - 125 * scale, y: h * (up ? 0.33 : 0.27), words: h * (up ? 0.53 : 0.605), address: h * (up ? 0.685 : 0.745), heads: h * (up ? 0.845 : 0.905) };
    // The same confetti every time.
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    this.bursts = Array.from({ length: 90 }, (_, i) => ({ angle: rand() * TURN, speed: 0.35 + rand() * 0.95, turn: rand() * TURN, spin: (rand() - 0.5) * 9, kind: i % 5, colour: CONFETTI[i % 6]!, size: 0.7 + rand() * 0.8 }));
    const n = up ? 22 : 18;
    this.pieces = Array.from({ length: n }, (_, i) => {
      const right = i % 2;
      const x = up ? (right ? 0.88 : 0.05) + rand() * 0.07 : (right ? 0.8 : 0.04) + rand() * 0.16;
      const y = (up ? 0.05 + 0.9 * (i / n) : 0.08 + 0.86 * (i / n)) + rand() * 0.03;
      return { x, y, kind: i % 5, colour: CONFETTI[(i * 5 + 1) % 6]!, turn: rand() * 3, size: 0.9 + rand() * 0.5 };
      // Upright, the logo, the words and the address reach the sides: none beside them.
    }).filter((b) => !up || ![[0.25, 0.41], [0.64, 0.73], [0.79, 0.9]].some(([a, z]) => b.y > a! && b.y < z!));
    const glow = document.createElement('canvas');
    glow.width = Math.ceil(w / GLOW_SHRINK);
    glow.height = Math.ceil(h / GLOW_SHRINK);
    this.glow = glow.getContext('2d')!;
    this.handWidth = (up ? 760 : 820) * this.u;
    this.hands = { left: this.hand('left'), right: this.hand('right') };
  }

  /** Draws the moment `ms` after the recording's end. */
  draw(ms: number): void {
    const { ctx } = this;
    const t = Math.min(ms, OUTRO_MS) / 1000;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = NIGHT;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (t < T.fold) this.pull(t);
    if (t >= T.strips && t < T.hit + 0.02) this.sing(t);
    if (t >= T.hit - 0.03) this.sign(t);
    if (this.last && t < FADE_S) {
      ctx.globalAlpha = 1 - t / FADE_S;
      ctx.drawImage(this.last, 0, 0, this.w, this.h);
    }
    ctx.restore();
  }

  /** The hands pinch, pull a string out and let it ring. */
  private pull(t: number): void {
    const { ctx, w, h, u, upright } = this;
    const cx = w / 2;
    const cy = h / 2;
    const enter = easeOut(part(t, T.in, T.stretch));
    const stretch = easeBoth(part(t, T.stretch, T.tug - 0.12));
    const tug = pop(part(t, T.tug - 0.1, T.tug + 0.1));
    const leave = easeIn(part(t, T.tug + 0.18, T.tug + 0.55));
    const reach = w * (upright ? 0.265 : 0.25);
    const d = mix(w * 0.62, 26 * u, enter) * (1 - stretch) + reach * stretch + reach * 0.12 * tug;
    const strain = stretch > 0.9 && t < T.tug ? Math.sin(t * 140) * 3 * u : 0;
    this.pieces.forEach((b, i) => {
      const a = easeOut(part(t, 0.05 + i * 0.02, 0.5 + i * 0.02)) * (1 - leave);
      if (a > 0) this.piece(b, b.x * w, b.y * h + (1 - a) * 40 * u, b.turn + t * 0.3, b.size * u * 1.15, a * 0.8);
    });
    const left: P = [cx - d, cy + strain];
    const right: P = [cx + d, cy - strain];
    if (enter > 0.93) this.neon(wave(left, right, swing(t, T.tug, (upright ? 95 : 120) * u, 11, 0.35)), 11 * u, 1 + 0.8 * part(t, T.tug - 0.05, T.tug) * (1 - part(t, T.tug, T.tug + 0.5)));
    const scale = this.handWidth / HAND_BOX.width;
    const pinchX = (HAND_PINCH.x - HAND_BOX.x) * scale;
    const pinchY = (HAND_PINCH.y - HAND_BOX.y) * scale;
    for (const [image, at, sign] of [[this.hands.left, left, -1], [this.hands.right, right, 1]] as const) {
      ctx.save();
      ctx.translate(at[0] + sign * leave * w * 0.7, at[1] + leave * h * 0.1);
      ctx.rotate(sign * (0.1 * (1 - stretch) - 0.05 * tug));
      ctx.drawImage(image, sign < 0 ? -pinchX : pinchX - this.handWidth, -pinchY);
      ctx.restore();
    }
    const ring = part(t, T.tug, T.tug + 0.45);
    if (ring > 0 && ring < 1) {
      ctx.save();
      ctx.strokeStyle = CORE;
      ctx.globalAlpha = (1 - ring) * 0.7;
      ctx.lineWidth = 16 * u * (1 - ring);
      ctx.beginPath();
      ctx.arc(cx, cy, easeOut(ring) * w * 0.5, 0, TURN);
      ctx.stroke();
      ctx.restore();
    }
  }

  /** Six panels slide in, each a string with its singer (rows upright, columns sideways); they strum and fold up. */
  private sing(t: number): void {
    const { ctx, w, h, u, upright: up } = this;
    const fold = easeIn(part(t, T.fold, T.hit));
    const n = SINGERS.length;
    SINGERS.forEach((s, i) => {
      const t0 = T.strips + i * T.gap;
      const e = easeOut(part(t, t0 - 0.06, t0 + 0.2));
      if (e <= 0) return;
      const from = (1 - e) * (i % 2 ? 1 : -1);
      const rw = up ? w : w / n;
      const rh = mix(up ? h / n : h, 1.5 * u, fold);
      const rx = up ? from * w : i * rw;
      const ry = mix(up ? (i * h) / n : from * h, this.logo.y, fold);
      ctx.save();
      ctx.beginPath();
      ctx.rect(rx, ry, rw + 1, rh + 1);
      ctx.clip();
      ctx.fillStyle = s.panel;
      ctx.fillRect(rx, ry, rw + 1, rh + 1);
      const a = swing(t, t0, 34 * u, 4.2 + i * 0.45, 0.45);
      const b = swing(t, T.strum + i * 0.022, 46 * u, 4.6 + i * 0.45, 0.5);
      const from_: P = up ? [rx - 20 * u, ry + rh / 2] : [rx + rw / 2, ry - 20 * u];
      const to: P = up ? [rx + rw + 20 * u, ry + rh / 2] : [rx + rw / 2, ry + rh + 20 * u];
      const line = wave(from_, to, (k) => a(k) + b(k));
      for (const [colour, width] of [[INK, 17], [s.colour, 8]] as const) this.line(line, colour, width * u);
      if (fold < 0.75) {
        const at = line[Math.round([0.62, 0.36, 0.6, 0.38, 0.62, 0.4][i]! * 40)]!;
        const sing = Math.max(t > t0 ? Math.exp(-(t - t0) / 0.22) : 0, t > T.strum + i * 0.022 ? 1.15 * Math.exp(-(t - T.strum) / 0.42) : 0);
        const size = (up ? 2.5 : 2.55) * u * pop(part(t, t0, t0 + 0.26)) * (1 + 0.13 * sing) * (1 - fold * 0.9);
        const look: P = t < T.strum - 0.15 ? (up ? [i % 2 ? -0.6 : 0.6, 0.8] : [0.5, 0.2]) : [0, 0.1];
        this.head(i, at, size, sing, look, Math.sin((t - t0) * 17) * 0.17 * sing, t > 1.98 + i * 0.012 && t < 2.06 + i * 0.012);
      }
      if (i < n - 1 && fold < 0.9) this.line(up ? [[rx, ry + rh], [rx + rw, ry + rh]] : [[rx + rw, ry], [rx + rw, ry + rh]], INK, 8 * u);
      ctx.restore();
    });
  }

  /** The panels' string becomes the logo's; then the words, the address, and the six take a bow. */
  private sign(t: number): void {
    const { ctx, w, h, u, logo, upright: up } = this;
    const cx = w / 2;
    const s = logo.scale;
    this.pieces.forEach((b, i) => {
      const a = pop(part(t, T.hit + 0.25 + i * 0.03, T.hit + 0.65 + i * 0.03));
      if (a > 0) this.piece(b, b.x * w, b.y * h + Math.sin(t * 1.6 + i) * 7 * u, b.turn + Math.sin(t * 0.9 + i) * 0.25, b.size * u * 1.25 * a, clamp(a));
    });
    const since = t - T.hit;
    if (since >= 0 && since < 1.6)
      for (const b of this.bursts) {
        const go = Math.hypot(w, h) * 0.52 * b.speed * (1 - Math.exp(-since * 3.4));
        this.piece(b, cx + Math.cos(b.angle) * go * (up ? 0.72 : 1), logo.y + Math.sin(b.angle) * go * (up ? 1 : 0.62) + since * since * 160 * u, b.turn + b.spin * since, b.size * u * 1.2, clamp(1.5 - since * 1.05));
      }
    ctx.save();
    ctx.translate(logo.x, logo.y - 46 * s);
    ctx.scale(s, s);
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = 11;
    ctx.setLineDash([260]);
    LETTERS.forEach((d, i) => {
      const k = part(t, T.hit + 0.02 + i * 0.07, T.hit + 0.4 + i * 0.07);
      if (k <= 0) return;
      ctx.save();
      ctx.translate(0, (1 - pop(k)) * 46);
      ctx.lineDashOffset = 260 * (1 - easeOut(k));
      ctx.stroke(new Path2D(d));
      ctx.restore();
    });
    ctx.restore();

    const k = easeOut(part(t, T.hit - 0.02, T.hit + 0.28));
    const x0 = mix(-40, logo.x + 8 * s, k);
    const x1 = mix(w + 40, logo.x + 240 * s, k);
    const a = swing(t, T.hit + 0.06, 30 * u, 7, 0.45);
    const b = swing(t, T.last, 34 * u, 7, 0.6);
    const flash = Math.max(Math.exp(-Math.abs(since) / 0.3), t > T.last ? Math.exp(-(t - T.last) / 0.4) : 0);
    this.neon(wave([x0, logo.y], [x1, logo.y], (z) => a(z) + b(z)), 5.6 * s, 1 + 0.9 * flash);
    const dot = 6.8 * s * pop(part(t, T.hit + 0.2, T.hit + 0.45));
    ctx.fillStyle = PAPER;
    for (const x of [x0, x1]) this.dot(x, logo.y, dot);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    (up ? ['Pull music', 'out of thin air'] : ['Pull music out of thin air']).forEach((words, i) => {
      const k = part(t, T.tag + i * 0.1, T.tag + 0.35 + i * 0.1);
      if (k <= 0) return;
      ctx.save();
      ctx.globalAlpha = easeOut(k);
      ctx.fillStyle = PAPER;
      ctx.font = `700 ${(up ? 100 : 84) * u}px ${OUTRO_FONT}, sans-serif`;
      ctx.fillText(words, cx, logo.words + i * 112 * u + (1 - pop(k)) * 46 * u);
      ctx.restore();
    });
    const pill = pop(part(t, T.pill, T.pill + 0.32));
    if (pill > 0) {
      const pw = (up ? 760 : 640) * u;
      const ph = (up ? 128 : 108) * u;
      ctx.save();
      ctx.translate(cx, logo.address);
      ctx.scale(pill, pill);
      ctx.rotate((1 - pill) * -0.12);
      for (const [dx, dy, colour] of [[10 * u, 11 * u, CORAL], [0, 0, GOLD]] as const) this.line([[dx - (pw - ph) / 2, dy], [dx + (pw - ph) / 2, dy]], colour, ph);
      ctx.fillStyle = INK;
      ctx.font = `700 ${(up ? 70 : 60) * u}px ${OUTRO_FONT}, sans-serif`;
      ctx.fillText('taut.atraxia.org', 0, 3 * u);
      ctx.restore();
    }
    SINGERS.forEach((_, i) => {
      const t0 = T.heads + i * 0.06;
      const k = pop(part(t, t0, t0 + 0.34));
      if (k <= 0) return;
      const sing = t > T.last ? 1.1 * Math.exp(-(t - T.last - i * 0.02) / 0.45) : 0;
      const at: P = [cx + (i - 2.5) * (up ? 158 : 170) * u, logo.heads + (1 - k) * 260 * u + Math.sin((t - t0) * 5 + i * 0.9) * 7 * u * k];
      this.head(i, at, (up ? 1.42 : 1.35) * u * (1 + 0.12 * sing), clamp(sing), [(2.5 - i) * 0.22, -0.75], Math.sin(t * 4 + i) * 0.07 + Math.sin((t - T.last) * 18) * 0.14 * sing, t > 4.86 && t < 4.94);
    });
  }

  // ---------- drawing ----------

  private line(pts: readonly P[], colour: string, width: number): void {
    const { ctx } = this;
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.beginPath();
    pts.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.stroke();
  }

  private dot(x: number, y: number, r: number): void {
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, TURN);
    this.ctx.fill();
  }

  /** The glowing gold string: rings from wide and faint to narrow, each adding what a blurred line has more there. */
  private neon(pts: readonly P[], width: number, bright: number): void {
    const { ctx, glow } = this;
    glow.setTransform(1, 0, 0, 1, 0, 0);
    glow.globalAlpha = 1;
    glow.clearRect(0, 0, glow.canvas.width, glow.canvas.height);
    glow.scale(1 / GLOW_SHRINK, 1 / GLOW_SHRINK);
    glow.lineCap = glow.lineJoin = 'round';
    glow.strokeStyle = GOLD;
    const path = new Path2D();
    pts.forEach(([x, y]) => path.lineTo(x, y));
    let outside = 0;
    for (let i = RINGS; i > 0; i--) {
      const inner = GLOW_REACH * ((i - 0.5) / RINGS) ** 1.5;
      const wide = Math.min(1, 0.5 * bright) * blurred(inner, 1.7, 2.6);
      const close = Math.min(1, 0.7 * bright) * blurred(inner, 0.9, 0.8);
      const here = 1 - (1 - wide) * (1 - close);
      glow.globalAlpha = clamp(1 - (1 - here) / (1 - outside));
      outside = here;
      glow.lineWidth = 2 * GLOW_REACH * (i / RINGS) ** 1.5 * width;
      glow.stroke(path);
    }
    ctx.drawImage(glow.canvas, 0, 0, glow.canvas.width * GLOW_SHRINK, glow.canvas.height * GLOW_SHRINK);
    this.line(pts, GOLD, width);
    this.line(pts, CORE, width * 0.38);
  }

  private piece(b: { kind: number; colour: string }, x: number, y: number, turn: number, s: number, alpha: number): void {
    if (alpha <= 0) return;
    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(turn);
    ctx.scale(s, s);
    ctx.strokeStyle = ctx.fillStyle = b.colour;
    ctx.lineWidth = 7;
    ctx.beginPath();
    switch (b.kind) {
      case 0: // squiggle
        for (let i = 0; i <= 24; i++) ctx.lineTo(-28 + i * 2.33, Math.sin((i / 24) * 12.6) * 8);
        break;
      case 1: // triangle
        ctx.moveTo(0, -18);
        ctx.lineTo(17, 13);
        ctx.lineTo(-17, 13);
        break;
      case 2: // ring
        ctx.arc(0, 0, 12, 0, TURN);
        break;
      case 3: // plus
        ctx.moveTo(-13, 0);
        ctx.lineTo(13, 0);
        ctx.moveTo(0, -13);
        ctx.lineTo(0, 13);
        break;
      default: // zigzag
        ctx.moveTo(-24, 8);
        ctx.lineTo(-8, -8);
        ctx.lineTo(8, 8);
        ctx.lineTo(24, -8);
    }
    if (b.kind === 1) ctx.fill();
    else ctx.stroke();
    ctx.restore();
  }

  /** A singer's face: `sing` opens its mouth (0..1), `look` turns its eyes. */
  private head(i: number, [x, y]: P, size: number, sing: number, look: P, turn: number, blink: boolean): void {
    const { ctx } = this;
    const s = SINGERS[i]!;
    const outline = new Path2D(s.shape);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    ctx.scale(size, size);
    ctx.fillStyle = s.colour;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.fill(outline);
    ctx.stroke(outline);
    if (s.inset) {
      ctx.translate(0, 10);
      ctx.scale(0.78, 0.78);
    }
    for (const eye of [-14, 14]) {
      ctx.save();
      ctx.translate(eye, -9);
      ctx.scale(1, blink ? 0.12 : 1);
      ctx.fillStyle = '#fff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, TURN);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = INK;
      this.dot(look[0] * 4.4, look[1] * 4.4, 4.8);
      ctx.restore();
    }
    ctx.beginPath();
    if (sing > 0.06) {
      ctx.fillStyle = INK;
      ctx.ellipse(0, 16 + sing * 2, 6 + sing * 6, 2 + sing * 12, 0, 0, TURN);
      ctx.fill();
    } else {
      ctx.lineWidth = 4;
      ctx.moveTo(-9, 11);
      ctx.quadraticCurveTo(0, 21, 9, 11);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** A hand drawn once at its size, to be stamped on every frame. */
  private hand(side: 'left' | 'right'): HTMLCanvasElement {
    const c = document.createElement('canvas');
    const scale = this.handWidth / HAND_BOX.width;
    c.width = Math.ceil(this.handWidth);
    c.height = Math.ceil(HAND_BOX.height * scale);
    const ctx = c.getContext('2d')!;
    if (side === 'right') {
      ctx.translate(this.handWidth, 0);
      ctx.scale(-1, 1);
    }
    ctx.scale(scale, scale);
    ctx.translate(-HAND_BOX.x, -HAND_BOX.y);
    HAND_SHAPES.forEach((d, i) => {
      ctx.fillStyle = HAND_COLOURS[side][i]!;
      ctx.fill(new Path2D(d));
    });
    ctx.strokeStyle = HAND_COLOURS[side][1]!;
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.stroke(new Path2D(SLEEVE_LINES));
    return c;
  }
}
