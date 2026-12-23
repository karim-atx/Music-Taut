/**
 * The playable string at the top of the landing page. Two cartoon hands hold
 * it: drag one to stretch the string (longer = lower, as in the app), and
 * sweep across the string to pluck it.
 */
import { VOICING } from '../audio/voicing';
import { INSTRUMENTS, type InstrumentId } from '../model/instruments';
import { noteWindow } from '../model/pitch';
import { Vibration, tauFromT60, visibleFrequency } from '../model/vibration';
import { Confetti } from './confetti';
import { hz, pluck } from './sound';

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
/** The pinch point inside hand-left.svg, as a share of the picture (viewBox -1700 230 2760 2560). */
export const PINCH = { x: (936 + 1700) / 2760, y: (543 - 230) / 2560 };
/** Picture width for a hand drawn at 1 px per drawing unit. */
export const ART_W = 2760;

export interface Pt { x: number; y: number }
type Side = 'left' | 'right';

const $ = <T extends Element>(id: string) => document.getElementById(id) as unknown as T;

/** How much larger than normal the page is drawn (see the root font size in landing.css). */
export const rootUnit = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;

/** What the journey (journey.ts) needs to take the string over from the hands. */
export interface HeroString {
  /** The string's two ends and its colour, in the play area. */
  line(): { a: Pt; b: Pt; colour: string };
  /** How far the string swings at `t` (0..1) along it, in px. */
  offset(t: number, now: number): number;
  /** Off: nothing moves or is drawn (out of sight). */
  run(on: boolean): void;
}

export function startStage(calm: boolean): { select(id: InstrumentId, sound?: boolean): void } & HeroString {
  const stage = $<HTMLElement>('stage');
  const play = $<HTMLElement>('play');
  const band = $<HTMLButtonElement>('band');
  const note = $<HTMLElement>('note');
  const hands = { left: $<HTMLImageElement>('hand-left'), right: $<HTMLImageElement>('hand-right') };
  const grips = { left: $<HTMLElement>('grip-left'), right: $<HTMLElement>('grip-right') };
  const lines = [...$<SVGElement>('string').querySelectorAll('path')];
  const confetti = new Confetti($<HTMLCanvasElement>('confetti'));

  let w = 0;
  let h = 0;
  let scale = 0.26;
  /** Root text size over 16 px: 1 on ordinary screens, up to 2.5 on very large ones. */
  let unit = 1;
  let id: InstrumentId = 'guitar';
  let notes = noteWindow(id);
  let step = 5;
  let vib = new Vibration(5, 0.6);
  let touched = false;
  let hits = 0;
  // Hand positions as shares of the play area, so they survive a resize.
  const at: Record<Side, Pt> = { left: { x: 0.24, y: 0.5 }, right: { x: 0.76, y: 0.42 } };
  // Where the player put them: a small window pushes them together, a larger one lets them back.
  const put: Record<Side, Pt> = { left: { ...at.left }, right: { ...at.right } };
  const kick: Record<Side, number> = { left: 0, right: 0 };

  const px = (s: Side): Pt => ({ x: at[s].x * w, y: at[s].y * h });
  const minGap = () => Math.min(150 * unit, w * 0.3);

  function measure(): void {
    const r = play.getBoundingClientRect();
    w = r.width;
    h = r.height;
    unit = rootUnit();
    scale = Math.max(0.12, Math.min(0.27 * unit, (w / unit / 5200 + 0.06) * unit, h / 1150));
    for (const s of ['left', 'right'] as const) hands[s].style.width = `${ART_W * scale}px`;
    confetti.resize(w, h, Math.min(2, devicePixelRatio || 1));
    for (const s of ['left', 'right'] as const) at[s] = { ...put[s] };
    settle(false);
  }

  /** Keeps the hands on stage, then works out the note. */
  function settle(ticks: boolean): void {
    const edge = Math.max(34, 240 * scale) / w;
    const gap = minGap() / w;
    const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
    at.left.x = clamp(at.left.x, edge, 1 - edge - gap);
    at.right.x = clamp(at.right.x, at.left.x + gap, 1 - edge);
    for (const s of ['left', 'right'] as const) at[s].y = clamp(at[s].y, 0.2, 0.78);
    const a = px('left');
    const b = px('right');
    const long = w * (1 - 2 * edge);
    const t = clamp((Math.hypot(b.x - a.x, b.y - a.y) - minGap()) / (long - minGap()), 0, 1);
    const next = Math.round(t * (notes.length - 1));
    if (next !== step) {
      step = next;
      if (ticks) pluck({ instrument: id, midi: midi(), strength: 0.3, tick: true });
    }
    const m = midi();
    note.textContent = NAMES[m % 12]! + (Math.floor(m / 12) - 1);
    for (const s of ['left', 'right'] as const) {
      grips[s].setAttribute('aria-valuenow', String(step));
      grips[s].setAttribute('aria-valuetext', note.textContent);
      grips[s].style.transform = `translate(${px(s).x}px, ${px(s).y}px)`;
    }
    // Only this strip blocks scrolling on touch screens; the rest of the page still scrolls.
    const pad = Math.min(46 * unit, h * 0.24);
    band.style.left = `${a.x}px`;
    band.style.width = `${b.x - a.x}px`;
    band.style.top = `${Math.min(a.y, b.y) - pad}px`;
    band.style.height = `${Math.abs(a.y - b.y) + pad * 2}px`;
  }

  const keep = () => {
    put.left = { ...at.left };
    put.right = { ...at.right };
  };

  const midi = () => notes[notes.length - 1 - step] ?? notes[0]!;

  function flick(position: number, strength: number, sound = true): void {
    const a = px('left');
    const b = px('right');
    vib.excite(performance.now(), Math.max(0.25, strength), position);
    hits++;
    kick.left = kick.right = strength;
    const x = a.x + (b.x - a.x) * position;
    if (!calm) confetti.burst(x, a.y + (b.y - a.y) * position, sound ? strength : strength * 0.6);
    if (sound) pluck({ instrument: id, midi: midi(), strength, position, pan: (x / w) * 1.4 - 0.7 });
    stage.dataset.hit = stage.dataset.hit === 'a' ? 'b' : 'a';
  }

  function select(next: InstrumentId, sound = true): void {
    id = next;
    notes = noteWindow(id);
    vib = new Vibration(visibleFrequency(hz(notes[5]!)), tauFromT60(VOICING[id].t60) * 0.9);
    stage.dataset.instrument = id;
    settle(false);
    if (sound) {
      touched = true;
      flick(0.35, 0.7);
    }
  }

  // ---- Plucking: any sweep across the line between the hands ----
  let last: (Pt & { t: number }) | null = null;
  function sweep(e: PointerEvent): void {
    const r = play.getBoundingClientRect();
    const p = { x: e.clientX - r.left, y: e.clientY - r.top, t: e.timeStamp };
    if (last && !dragging) {
      const a = px('left');
      const b = px('right');
      const side = (q: Pt) => (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
      const s0 = side(last);
      const s1 = side(p);
      if (s0 !== 0 && s0 > 0 !== s1 > 0) {
        const f = s0 / (s0 - s1);
        const x = last.x + (p.x - last.x) * f;
        const pos = (x - a.x) / (b.x - a.x);
        if (pos > 0.03 && pos < 0.97) {
          const speed = Math.hypot(p.x - last.x, p.y - last.y) / Math.max(4, p.t - last.t);
          touched = true;
          flick(pos, Math.min(1, 0.3 + speed * 0.35));
        }
      }
    }
    last = p;
  }
  stage.addEventListener('pointermove', (e) => {
    for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) sweep(c);
  });
  stage.addEventListener('pointerleave', () => (last = null));
  window.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') last = null; });
  // A tap (or Enter) on the strip plucks it too; a sweep has already sounded.
  let sweptAt = 0;
  band.addEventListener('pointerdown', (e) => {
    band.setPointerCapture(e.pointerId);
    sweptAt = hits;
  });
  band.addEventListener('click', (e) => {
    if (e.detail !== 0 && hits !== sweptAt) return;
    touched = true;
    const a = px('left');
    const b = px('right');
    const pos = e.detail === 0 ? 0.35 : (e.clientX - play.getBoundingClientRect().left - a.x) / (b.x - a.x);
    flick(Math.min(0.9, Math.max(0.1, pos)), 0.65);
  });

  // ---- Stretching ----
  let dragging: Side | null = null;
  for (const s of ['left', 'right'] as const) {
    const grip = grips[s];
    let from: Pt = { x: 0, y: 0 };
    grip.addEventListener('pointerdown', (e) => {
      dragging = s;
      touched = true;
      from = { x: e.clientX - px(s).x, y: e.clientY - px(s).y };
      grip.setPointerCapture(e.pointerId);
      stage.classList.add('holding');
    });
    grip.addEventListener('pointermove', (e) => {
      if (dragging !== s) return;
      at[s] = { x: (e.clientX - from.x) / w, y: (e.clientY - from.y) / h };
      settle(true);
      keep();
    });
    const drop = () => {
      if (dragging !== s) return;
      dragging = null;
      last = null;
      stage.classList.remove('holding');
      flick(0.5, 0.45);
    };
    grip.addEventListener('pointerup', drop);
    grip.addEventListener('pointercancel', drop);
    grip.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      touched = true;
      at[s] = { x: at[s].x + d[0]! * 0.04, y: at[s].y + d[1]! * 0.04 };
      settle(false);
      keep();
      flick(0.4, 0.45);
    });
  }

  // ---- Drawing ----
  let running = true;
  let ends: Record<Side, Pt> = { left: { x: 0, y: 0 }, right: { x: 0, y: 0 } };
  const swingPx = () => Math.min(44 * unit, Math.hypot(ends.right.x - ends.left.x, ends.right.y - ends.left.y) * 0.09) * (calm ? 0.3 : 1);
  let before = performance.now();
  let nextShow = before + 1400;
  function frame(now: number): void {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - before) / 1000);
    before = now;
    if (!running || document.hidden) return;
    // Until someone plays, the string plucks itself now and then.
    if (!touched && !calm && now > nextShow) {
      nextShow = now + 3400;
      flick(0.3 + Math.random() * 0.4, 0.6, false);
    }
    const sway = calm ? 0 : 1;
    ends = { left: px('left'), right: px('right') };
    for (const s of ['left', 'right'] as const) {
      kick[s] *= Math.exp(-dt * 6);
      const p = px(s);
      const still = dragging === s ? 0 : sway;
      const e = { x: p.x, y: p.y + Math.sin(now / 900 + (s === 'left' ? 0 : 2)) * 4 * still };
      ends[s] = e;
      const turn = (s === 'left' ? -1 : 1) * (kick[s] * 5 * Math.sin(now / 38) * sway + Math.sin(now / 1100) * 1.2 * still);
      const ox = (s === 'left' ? PINCH.x : 1 - PINCH.x) * ART_W * scale;
      const oy = PINCH.y * 2560 * scale;
      hands[s].style.transformOrigin = `${ox}px ${oy}px`;
      hands[s].style.transform = `translate(${e.x - ox}px, ${e.y - oy}px) rotate(${turn}deg)`;
    }
    const { left: a, right: b } = ends;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const swing = swingPx();
    vib.prune(now);
    let d = '';
    let mid = a;
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const o = vib.offset(t, now) * swing;
      const p = { x: a.x + (b.x - a.x) * t + nx * o, y: a.y + (b.y - a.y) * t + ny * o };
      if (i === 20) mid = p;
      d += `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    }
    for (const l of lines) l.setAttribute('d', d);
    note.style.transform = `translate(-50%, -50%) translate(${a.x + (b.x - a.x) / 2}px, ${mid.y - 46 * unit}px)`;
    confetti.draw(dt, w, h);
  }

  new ResizeObserver(measure).observe(play);
  // Zooming, or a font that arrives late, can move the play area or change the text size without resizing it.
  window.addEventListener('resize', measure);
  void document.fonts?.ready.then(measure);
  measure();
  select('guitar', false);
  requestAnimationFrame(frame);
  return {
    select,
    line: () => ({ a: ends.left, b: ends.right, colour: getComputedStyle(stage).getPropertyValue('--string').trim() }),
    offset: (t, now) => vib.offset(t, now) * swingPx(),
    run: (on) => (running = on),
  };
}

export const PICKER = INSTRUMENTS;
