/**
 * One string carries the page from section to section, moved by scrolling:
 *
 *   the hands let go of the string → it swings upright and fans out into six, each opens its colour field
 *   the fields lift like a curtain → the guitar's string stays, swings flat and carries the three moves as a washing line
 *   the cards drop, the line curls into a lens → a six-coloured shutter closes on one section and opens on the next
 *   the two hands come back and pull the last section up by its edge, which snaps tight: a string to play
 *
 * The page is as tall as the journey is long, and a window that stays put (#view) holds all sections as layers. Without
 * it (reduced motion, or a window too small for a whole section) the sections simply follow each other.
 */
import { VOICING } from '../audio/voicing';
import { INSTRUMENTS } from '../model/instruments';
import { Vibration, tauFromT60, visibleFrequency } from '../model/vibration';
import type { Choir } from './choir';
import { Confetti } from './confetti';
import { hz, pluck } from './sound';
import { ART_W, PINCH, rootUnit, type HeroString, type Pt } from './stage';

/** Each section stands still for `hold`, then goes over into the next during `go` (screen heights). */
const SCENES = [
  { hold: 0.1, go: 1.5 },
  { hold: 0.55, go: 1.4 },
  { hold: 0.6, go: 1.6 },
  { hold: 0.6, go: 1.1 },
  { hold: 0.12, go: 0 },
] as const;
/** Smallest a section's words and pictures may be drawn to fit the window; smaller windows get the plain page. */
const MIN_FIT = 0.8;
const COLOURS = INSTRUMENTS.map((i) => i.colour.dark);
const TAU = Math.PI * 2;

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** 0 before `a`, 1 after `b`. */
const part = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const soft = (t: number) => t * t * (3 - 2 * t);
const out = (t: number) => 1 - (1 - t) ** 3;
const into = (t: number) => t ** 3;
/** Goes a little too far and comes back. */
const back = (t: number, by = 1.4) => 1 + (by + 1) * (t - 1) ** 3 + by * (t - 1) ** 2;
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t) });
const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const blend = (a: string, b: string, t: number) => {
  const [p, q] = [hex(a), hex(b)];
  return `rgb(${p.map((v, i) => Math.round(mix(v, q[i]!, t))).join(' ')})`;
};
const path = (p: readonly Pt[]) => p.map((q, i) => `${i ? 'L' : 'M'}${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join('');

const NS = 'http://www.w3.org/2000/svg';
const svg = (name: string, parent: Element, cls = '') => {
  const e = document.createElementNS(NS, name);
  if (cls) e.setAttribute('class', cls);
  parent.append(e);
  return e;
};

/** A string as drawn everywhere on the page: ink edge, colour, bright middle. */
class Line {
  private readonly g: SVGElement;
  private readonly paths: SVGElement[];
  constructor(parent: Element) {
    this.g = svg('g', parent);
    this.paths = ['edge', 'glow', 'core'].map((c) => svg('path', this.g, c));
  }
  /** `heavy`: 0 a string, 1 the rim of the lens. */
  draw(d: string, colour: string, unit: number, heavy = 0): void {
    this.g.style.display = '';
    const width = [mix(13, 30, heavy) * unit, mix(8, 18, heavy) * unit, mix(1.6, 3, heavy) * unit];
    this.paths.forEach((p, i) => {
      p.setAttribute('d', d);
      p.style.strokeWidth = `${width[i]}px`;
    });
    this.paths[1]!.style.stroke = colour;
  }
  hide(): void {
    this.g.style.display = 'none';
  }
}

const $ = <T extends Element>(q: string) => document.querySelector(q) as unknown as T;

export function startJourney(hero: HeroString, choir: Choir, calm: boolean): void {
  const root = document.documentElement;
  const page = $<HTMLElement>('#journey');
  const view = $<HTMLElement>('#view');
  const stage = $<HTMLElement>('#stage');
  const play = $<HTMLElement>('#play');
  const thread = $<SVGElement>('#thread');
  const choirLayer = $<HTMLElement>('.choir');
  const say = $<HTMLElement>('.say');
  const moves = $<HTMLElement>('.moves');
  const movesTitle = $<HTMLElement>('.moves h2');
  const cards = [...document.querySelectorAll<HTMLElement>('.moves li')];
  const yours = $<HTMLElement>('.yours');
  const lens = $<SVGElement>('#lens');
  const footer = $<HTMLElement>('footer');
  const inners = [moves, yours, footer].map((s) => s.querySelector<HTMLElement>('.inner')!);
  const layers: HTMLElement[] = [stage, choirLayer, moves, yours, footer];

  const six = choir.singers.map(() => new Line(thread));
  const line = new Line(thread);
  const blades = COLOURS.map((c) => {
    const b = svg('path', lens, 'blade');
    b.style.fill = c;
    return b;
  });
  const clip = svg('clipPath', svg('defs', lens));
  clip.id = 'lens-clip';
  const clipCircle = svg('circle', clip);
  const shutter = svg('g', lens);
  shutter.setAttribute('clip-path', 'url(#lens-clip)');
  shutter.append(...blades);
  const rim = new Line(lens);
  cards.forEach((c, i) => {
    const peg = document.createElement('span');
    peg.className = 'peg';
    peg.style.setProperty('--memphis', ['#ff6b5b', '#3d5afe', '#22c3a6'][i]!);
    c.prepend(peg);
  });
  const finale = new Finale(footer);

  let on = false;
  let heroSeen = true;
  new IntersectionObserver(([e]) => {
    heroSeen = e!.isIntersecting;
    if (!on) hero.run(heroSeen);
  }).observe(stage);
  let W = 0;
  let H = 0;
  /** Height that a phone's address bar never covers. */
  let safe = 0;
  let unit = 1;
  /** Where each hold and each change starts, px of scrolling. */
  let starts: { hold: number; go: number; end: number }[] = [];
  let length = 0;
  let narrow = false;
  // Resting places, measured with nothing moved.
  let playBox = { x: 0, y: 0 };
  let singersTop = 0;
  let plateTop = 0;
  let lineY = 0;
  let beadX = 0;
  /** Narrow windows: the line hangs from here, below the title. */
  let beadY = 0;
  /** The middle of the picture with the people. */
  let people: Pt = { x: 0, y: 0 };

  /** Turns the journey on if every section fits the window, and measures. */
  function measure(): void {
    unit = rootUnit();
    root.classList.add('journey', 'measuring');
    W = view.clientWidth;
    H = view.clientHeight;
    safe = moves.clientHeight;
    narrow = matchMedia('(max-width: 760px)').matches;
    const fits = inners.map((e) => {
      e.style.scale = '';
      return safe / e.offsetHeight;
    });
    const singersHeight = choir.singers[0]!.el.parentElement!.clientHeight;
    const next = !calm && Math.min(...fits) >= MIN_FIT && singersHeight >= 150;
    if (next) {
      inners.forEach((e, i) => (e.style.scale = String(Math.min(1, fits[i]!))));
      const box = view.getBoundingClientRect();
      const at = (e: Element) => {
        const r = e.getBoundingClientRect();
        return { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height };
      };
      playBox = at(play);
      const singers = at(choir.singers[0]!.el);
      singersTop = singers.y;
      plateTop = at(choir.singers[0]!.el.querySelector('span')!).y;
      const pictures = cards.map((c) => at(c.querySelector('button')!));
      lineY = pictures[0]!.y - 14 * unit * Math.min(1, fits[0]!);
      beadX = pictures[0]!.x + pictures[0]!.w / 2;
      beadY = pictures[0]!.y - 16 * unit;
      const group = at(yours.querySelector('img')!);
      people = { x: group.x + group.w / 2, y: group.y + group.h / 2 };
      let y = 0;
      starts = SCENES.map((s) => {
        const hold = y;
        const go = hold + s.hold * safe;
        y = go + s.go * safe;
        return { hold, go, end: y };
      });
      const place = on && length ? shownAt / length : null;
      const same = length === y;
      length = y;
      page.style.height = `${length + H}px`;
      // Another size (a phone turned): the same place in the journey.
      if (place !== null && !same) {
        shownAt = place * length;
        scrollTo({ top: page.getBoundingClientRect().top + scrollY + shownAt, behavior: 'instant' });
      }
      finale.measure(W, H, safe, at(footer.querySelector('h2')!).y, unit);
    }
    root.classList.remove('measuring');
    if (!next) {
      root.classList.remove('journey');
      page.style.height = '';
      reset();
    }
    if (next && !on) shownAt = -page.getBoundingClientRect().top;
    on = next;
    drawn = '';
    // Hidden parts keep still. The plain page looks after itself.
    if (!on) {
      choir.run(true);
      hero.run(heroSeen);
    }
  }

  const bare = (e: HTMLElement | SVGElement) => {
    for (const p of ['translate', 'rotate', 'scale', 'opacity', 'visibility', 'clip-path']) e.style.removeProperty(p);
  };
  /** Leaves the plain page as if the journey had never been. */
  function reset(): void {
    for (const l of [...layers, thread, lens]) {
      l.classList.remove('on', 'live');
      bare(l);
    }
    for (const e of [...inners, say, movesTitle, ...cards, ...heroParts, ...shapes, ...parts.flat()]) bare(e);
    for (const s of choir.singers) s.drop = 1;
  }

  const heroParts = [$<HTMLElement>('.stage header'), $<HTMLElement>('.intro'), $<HTMLElement>('.bar'), $<HTMLElement>('#hand-left'), $<HTMLElement>('#hand-right'), $<HTMLElement>('#string'), $<HTMLElement>('#note'), $<HTMLElement>('#confetti')];
  const shapes = [...document.querySelectorAll<SVGElement>('.shapes svg')];
  const partsOf = (s: Choir['singers'][number]) => [s.el, s.el.querySelector<HTMLElement>('.field')!, s.el.querySelector('svg') as unknown as HTMLElement, s.el.querySelector<HTMLElement>('span')!];
  const parts = choir.singers.map(partsOf);
  /** Moves an element without touching the transforms that its own script or hover style uses. */
  const shift = (e: HTMLElement | SVGElement, x: number, y: number) => (e.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`);

  // ---- Scene 1: the hands let go, one string becomes six ----
  function fan(t: number, now: number): void {
    const [header, intro, bar, left, right, string, note, confetti] = heroParts as [HTMLElement, ...HTMLElement[]];
    const lift = into(part(t, 0, 0.34));
    shift(header!, 0, -lift * safe * 0.9);
    shift(intro!, 0, -lift * safe * 0.9);
    shift(bar!, 0, into(part(t, 0, 0.3)) * safe * 0.4);
    const go = into(part(t, 0.06, 0.4));
    shift(left!, -go * W * 0.75, go * safe * 0.35);
    shift(right!, go * W * 0.75, go * safe * 0.35);
    // The shapes fly outwards from the middle.
    shapes.forEach((s, i) => {
      if (i === 0) s.style.scale = String(1 - soft(part(t, 0.1, 0.55)));
      else {
        const side = s.matches('.ring, .dots, .zig') ? 1 : -1;
        shift(s, side * into(part(t, 0.04 * i, 0.4 + 0.03 * i)) * W * 0.5, 0);
      }
    });
    const taken = t > 0;
    for (const e of [string!, note!]) e.style.visibility = taken ? 'hidden' : '';
    confetti!.style.opacity = String(1 - part(t, 0, 0.2));

    const { a, b, colour } = hero.line();
    const A = { x: a.x + playBox.x, y: a.y + playBox.y };
    const B = { x: b.x + playBox.x, y: b.y + playBox.y };
    const from = lerp(A, B, 0.5);
    const angle = Math.atan2(B.y - A.y, B.x - A.x);
    const half = Math.hypot(B.x - A.x, B.y - A.y) / 2;
    const cell = W / 6;
    shift(say, 0, (back(part(t, 0.42, 0.62), 0.7) - 1) * (singersTop + 60));
    choir.singers.forEach((s, i) => {
      // Those that travel furthest leave last, so the six open like a fan.
      const late = Math.abs(i - 2.5) * 0.028;
      const m = soft(part(t, 0.1 + late, 0.52 + late));
      const turn = back(m, 0.5);
      const upright = part(t, 0.52 + late, 0.53 + late) > 0;
      const c = lerp(from, { x: (i + 0.5) * cell, y: (singersTop + plateTop) / 2 }, m);
      // Longer than its field while it turns, so it lands from beyond the edges.
      const r = mix(half, (plateTop - singersTop) / 2 + 60, soft(part(t, 0.12, 0.5)));
      const o = mix(angle, Math.PI / 2, turn);
      const calmer = 1 - part(t, 0, 0.35);
      const p: Pt[] = [];
      for (let k = 0; k <= 32; k++) {
        const f = k / 32;
        // The hero's own swing at first; a whip through the turn.
        const w = hero.offset(f, now) * calmer + Math.sin(f * Math.PI * 2) * Math.sin(m * Math.PI) * 26 * unit * (i % 2 ? 1 : -1);
        const u = (f - 0.5) * 2 * r;
        p.push({ x: c.x + Math.cos(o) * u - Math.sin(o) * w, y: c.y + Math.sin(o) * u + Math.cos(o) * w });
      }
      const open = out(part(t, 0.58 + i * 0.03, 0.72 + i * 0.03));
      if (open < 1 || !upright) six[i]!.draw(path(p), blend(colour, COLOURS[INSTRUMENTS.findIndex((x) => x.id === s.id)]!, soft(part(t, 0.12, 0.45))), unit);
      else six[i]!.hide();
      const [, field, drawing, plate] = parts[i]!;
      field!.style.clipPath = open < 1 ? `inset(0 ${(50 - open * 50).toFixed(2)}%)` : '';
      drawing!.style.visibility = open > 0 ? '' : 'hidden';
      shift(plate!, 0, (1 - back(part(t, 0.62 + i * 0.03, 0.78 + i * 0.03), 1)) * 90 * unit);
      s.drop = back(part(t, 0.7 + i * 0.025, 0.86 + i * 0.025), 1.8);
    });
  }

  // ---- Scene 2: the curtain lifts, the guitar's string becomes a washing line ----
  const GUITAR = choir.singers.findIndex((s) => s.id === 'guitar');
  const LEAVE = choir.singers.map((s, i) => [i, s.id === 'guitar' ? 99 : Math.abs(i - 2.5)] as const).sort((a, b) => (a[1] === 99 ? 1 : b[1] === 99 ? -1 : b[1] - a[1])).map(([i]) => i);
  const wobble = new Vibration(5, 0.5);
  /** The line's swing at `f` along it: a pluck, and the weight of the cards. */
  const lineSwing = (f: number, now: number, load: number) => wobble.offset(f, now) * 22 * unit + Math.sin(f * Math.PI) * 9 * unit * load;

  function curtain(t: number, now: number): void {
    shift(say, 0, -into(part(t, 0, 0.3)) * (singersTop + 60));
    LEAVE.forEach((i, n) => {
      const up = into(part(t, 0.04 + n * 0.055, 0.34 + n * 0.055));
      shift(parts[i]![0]!, 0, -up * (H + 80));
    });
    const m = part(t, 0.44, 0.78);
    const turn = back(soft(m), 0.9);
    const c = lerp({ x: ((GUITAR + 0.5) * W) / 6, y: (singersTop + plateTop) / 2 }, narrow ? { x: beadX, y: (beadY + H + 40) / 2 } : { x: W / 2, y: lineY }, soft(m));
    const o = narrow ? Math.PI / 2 : mix(Math.PI / 2, 0, turn);
    const r = mix((plateTop - singersTop) / 2 + 60, narrow ? (H + 40 - beadY) / 2 : W / 2 + 60, soft(m));
    const p: Pt[] = [];
    for (let k = 0; k <= 40; k++) {
      const f = k / 40;
      const u = (f - 0.5) * 2 * r;
      const w = Math.sin(f * Math.PI) * Math.sin(m * Math.PI) * 40 * unit + lineSwing(f, now, narrow ? 0 : part(t, 0.7, 0.95));
      p.push({ x: c.x + Math.cos(o) * u - Math.sin(o) * w, y: c.y + Math.sin(o) * u + Math.cos(o) * w });
    }
    line.draw(path(p), '#ffc24b', unit);
    movesTitle.style.opacity = '';
    shift(movesTitle, 0, (1 - back(part(t, 0.4, 0.72), 0.8)) * safe * 0.22);
    movesTitle.style.opacity = String(part(t, 0.4, 0.55));
    cards.forEach((card, i) => {
      const come = back(part(t, 0.58 + i * 0.05, 0.86 + i * 0.05), 0.5);
      hang(card, i, (1 - come) * W * 1.05, 0, 0);
    });
  }

  // ---- Cards sway with the scrolling, as if on a real line ----
  const sway = cards.map(() => ({ a: 0, v: 0 }));
  const lastX = cards.map(() => 0);
  let push = 0;
  function swing(dt: number, speed: number): void {
    push = mix(push, clamp(speed, -1, 1), 1 - Math.exp(-dt * 14));
    sway.forEach((s, i) => {
      const steps = 3;
      for (let k = 0; k < steps; k++) {
        s.v += ((push * (narrow ? 5 : 13) - s.a) * 70 - s.v * 5.5) * (dt / steps) * (1 - i * 0.08);
        s.a += s.v * (dt / steps);
      }
    });
  }
  function hang(card: HTMLElement, i: number, x: number, y: number, turn: number): void {
    lastX[i] = x;
    shift(card, x, y);
    card.style.rotate = `${(sway[i]!.a + turn).toFixed(2)}deg`;
  }

  // ---- Scene 3: the line curls into a lens, its shutter clicks ----
  function lensAt(): { c: Pt; r: number } {
    return { c: { x: W / 2, y: safe / 2 }, r: Math.min(W * 0.36, safe * 0.3) };
  }
  function shoot(t: number, now: number): void {
    shift(movesTitle, 0, -into(part(t, 0, 0.26)) * safe * 0.5);
    cards.forEach((card, i) => {
      // Off the peg: a small hop, then down.
      const late = narrow ? 2 - i : i; // stacked cards: the lowest first
      const f = part(t, 0.02 + late * 0.05, 0.28 + late * 0.05);
      hang(card, i, f * (i - 1) * 60 * unit, -Math.sin(Math.min(1, f * 3) * Math.PI) * 18 * unit * (f > 0 ? 1 : 0) + into(f) * H * 1.15, f * f * (i % 2 ? -34 : 28));
    });
    const { c, r } = lensAt();
    const curl = soft(part(t, 0.16, 0.44));
    const grow = into(part(t, 0.7, 1));
    const reach = Math.hypot(W, H) / 2 + 60 * unit;
    const R = mix(r, reach, grow);
    const closed = part(t, 0.42, 0.56);
    const opened = part(t, 0.6, 0.86);
    if (curl < 1) {
      // An arc of `turn` radians in all: straight at 0, a full circle at 2π.
      const turn = curl * TAU;
      const long = mix(narrow ? H + 40 - beadY : W + 120, TAU * r, soft(part(t, 0.14, 0.42)));
      const middle = narrow ? lerp({ x: beadX, y: (beadY + H + 40) / 2 }, { x: c.x - r, y: c.y }, curl) : lerp({ x: W / 2, y: lineY }, { x: c.x, y: c.y - r }, curl);
      const p: Pt[] = [];
      for (let k = 0; k <= 72; k++) {
        const s = k / 72 - 0.5;
        const h = turn * s;
        const [x, y] = turn < 0.001 ? [s * long, 0] : [(Math.sin(h) * long) / turn, ((1 - Math.cos(h)) * long) / turn];
        const w = lineSwing(k / 72, now, narrow ? 0 : 1 - part(t, 0.05, 0.25)) * (1 - curl);
        p.push(narrow ? { x: middle.x + y + w, y: middle.y - x } : { x: middle.x + x, y: middle.y + y + w });
      }
      line.draw(path(p), '#ffc24b', unit, soft(part(t, 0.3, 0.44)));
      rim.hide();
    } else {
      line.hide();
      rim.draw(`M${c.x - R} ${c.y}a${R} ${R} 0 1 1 ${2 * R} 0a${R} ${R} 0 1 1 ${-2 * R} 0Z`, '#ffc24b', unit, 1);
    }
    // Six blades around a six-sided hole of size `a`, turning as they go.
    const hole = closed < 1 ? R * 1.18 * (1 - soft(closed)) : R * 1.18 * soft(opened);
    const spin = closed < 1 ? soft(closed) * 1.5 : 1.5 + soft(opened) * 1.7;
    shutter.style.display = closed > 0 && opened < 1 ? '' : 'none';
    clipCircle.setAttribute('cx', String(c.x));
    clipCircle.setAttribute('cy', String(c.y));
    clipCircle.setAttribute('r', String(R));
    if (closed > 0 && opened < 1) {
      const far = R * 3 + 10;
      const corner = (k: number) => ({ x: c.x + Math.cos(spin + (k * TAU) / 6) * hole, y: c.y + Math.sin(spin + (k * TAU) / 6) * hole });
      const along = (k: number) => spin + (k * TAU) / 6 + TAU / 3;
      blades.forEach((b, k) => {
        const p = corner(k);
        const q = corner(k + 1);
        b.setAttribute('d', `${path([q, { x: p.x + Math.cos(along(k)) * far, y: p.y + Math.sin(along(k)) * far }, { x: q.x + Math.cos(along(k + 1)) * far, y: q.y + Math.sin(along(k + 1)) * far }])}Z`);
      });
    }
    // The next section waits behind the closed shutter.
    const through = closed >= 1;
    yours.classList.toggle('on', through);
    yours.style.clipPath = t < 1 ? `circle(${R.toFixed(1)}px at ${c.x}px ${c.y}px)` : '';
    // The lens opens on the people; they go to their place as it grows past the edges.
    const settle = 1 - soft(part(t, 0.74, 1));
    shift(inners[1]!, (c.x - people.x) * settle, (c.y - people.y) * settle);
  }

  // ---- Keeping up with the scrolling ----
  let shownAt = 0;
  let before = performance.now();
  let drawn = '';
  let scene = 0;
  let speed = 0;

  function arrive(k: number, down: boolean): void {
    if (k === 1 && down) choir.hello();
    if (k === 2 && down) {
      wobble.excite(performance.now(), 0.9, 0.3);
      pluck({ instrument: 'guitar', midi: 48, strength: 0.45 });
    }
  }

  function frame(now: number): void {
    requestAnimationFrame(frame);
    if (!on || document.hidden) return;
    const dt = Math.min(0.05, (now - before) / 1000);
    before = now;
    const target = clamp(-page.getBoundingClientRect().top, 0, length);
    const was = shownAt;
    // A wheel moves in jumps: glide after it.
    shownAt = Math.abs(target - shownAt) < 0.4 ? target : mix(shownAt, target, 1 - Math.exp(-dt * 13));
    speed = dt > 0 ? (shownAt - was) / dt / safe : 0;
    let k = starts.findIndex((s) => shownAt < s.end);
    if (k < 0) k = SCENES.length - 1;
    const s = starts[k]!;
    const t = s.end > s.go ? part(shownAt, s.go, s.end) : 0;
    if (k !== scene) {
      arrive(k, k > scene);
      scene = k;
    }
    wobble.prune(now);
    swing(dt, speed);

    // Which layers show, and which one takes the pointer.
    const live = t < 0.08 ? k : t > 0.92 ? k + 1 : -1;
    const show = (e: Element, yes: boolean) => e.classList.toggle('on', yes);
    show(stage, k === 0);
    show(choirLayer, (k === 0 && t > 0.4) || k === 1);
    show(moves, (k === 1 && t > 0) || k === 2);
    show(thread, (k === 0 && t > 0) || (k === 1 && t > 0) || k === 2);
    show(lens, k === 2 && t > 0.4);
    show(footer, (k === 3 && t > 0) || k === 4);
    if (k !== 2) show(yours, k === 3);
    layers.forEach((l, i) => l.classList.toggle('live', i === live));
    root.dataset.scene = `${k}${t > 0 ? '+' : ''}`;
    hero.run(k === 0 && t < 0.5);
    choir.run((k === 0 && t > 0.5) || k === 1);

    // A scene's start and end are its two resting places; those stay as drawn until something moves.
    const key = `${k}:${t}`;
    const still = key === drawn;
    drawn = key;
    if (k === 0) {
      if (!still) fan(t, now);
      if (t === 0) for (const l of six) l.hide();
      line.hide();
    } else {
      for (const l of six) l.hide();
    }
    if (k === 1 && !still) {
      if (t === 0) fan(1, now);
      curtain(t, now);
    } else if (k === 1 && t > 0) curtain(t, now);
    if (k === 2) shoot(t, now);
    if (k === 3 && !still) {
      if (t === 0) shoot(1, now);
      shift(inners[1]!, 0, -into(t) * safe * 0.25);
    }
    if (k >= 3) finale.show(k === 3 ? t : 1, now, dt);
  }

  // Tab goes through the whole page: what gets the focus comes into view.
  view.addEventListener('focusin', (e) => {
    if (!on) return;
    const i = layers.findIndex((l) => l.contains(e.target as Node));
    if (i < 0 || layers[i]!.classList.contains('live')) return;
    const top = page.getBoundingClientRect().top + scrollY;
    scrollTo({ top: top + starts[i]!.hold + (i ? SCENES[i]!.hold * safe * 0.5 : 0), behavior: 'instant' });
  });

  new ResizeObserver(measure).observe(root);
  window.addEventListener('resize', measure);
  void document.fonts?.ready.then(measure);
  measure();
  requestAnimationFrame(frame);
}

/** The last section: a sheet pulled up by its edge, which ends as a string to play. */
class Finale {
  private readonly sheet = $<SVGElement>('#sheet path');
  private readonly hands: HTMLImageElement[];
  private readonly lines: SVGPathElement[];
  private readonly confetti: Confetti;
  private readonly inner: HTMLElement;
  private W = 0;
  private H = 0;
  private unit = 1;
  private rest = 0;
  private scale = 0.2;
  private x: readonly [number, number] = [0, 0];
  private vib = new Vibration(5, 0.6);
  private next = 0;
  private tight = false;
  private last: Pt | null = null;
  private kick = 0;

  constructor(private readonly footer: HTMLElement) {
    this.hands = [...footer.querySelectorAll<HTMLImageElement>('.hand')];
    this.lines = [...footer.querySelectorAll<SVGPathElement>('#grab .string path')];
    this.confetti = new Confetti(footer.querySelector('canvas')!);
    this.inner = footer.querySelector('.inner')!;
    this.lines[1]!.style.stroke = COLOURS[this.next]!;
    footer.addEventListener('pointermove', (e) => this.sweep(e));
    footer.addEventListener('pointerleave', () => (this.last = null));
    footer.addEventListener('pointerdown', (e) => {
      this.last = this.at(e);
      if (Math.abs(this.last.y - this.rest) < 44 * this.unit) this.play((this.last.x - this.x[0]) / (this.x[1] - this.x[0]), 0.7);
    });
  }

  measure(W: number, H: number, safe: number, title: number, unit: number): void {
    Object.assign(this, { W, H, unit });
    this.rest = Math.max(safe * 0.14, Math.min(safe * 0.24, title - 70 * unit));
    this.scale = Math.max(0.1, Math.min(0.24 * unit, (W / unit / 5200 + 0.05) * unit, safe / 4200));
    const edge = Math.max(W * 0.2, 150 * this.scale);
    this.x = [edge, W - edge];
    for (const h of this.hands) h.style.width = `${ART_W * this.scale}px`;
    this.confetti.resize(W, H, Math.min(2, devicePixelRatio || 1));
  }

  private at(e: PointerEvent): Pt {
    const r = this.footer.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private sweep(e: PointerEvent): void {
    const p = this.at(e);
    const q = this.last;
    this.last = p;
    if (!q || q.y < this.rest === p.y < this.rest) return;
    const x = q.x + ((p.x - q.x) * (this.rest - q.y)) / (p.y - q.y);
    this.play((x - this.x[0]) / (this.x[1] - this.x[0]), 0.65);
  }

  /** Every note from the next instrument, in its colour. */
  private play(position: number, strength: number, sound = true): void {
    if (position < 0.02 || position > 0.98) return;
    if (sound) this.next = (this.next + 1) % INSTRUMENTS.length;
    const i = INSTRUMENTS[this.next]!;
    const midi = [48, 67, 72, 50, 43, 60][this.next]!;
    this.lines[1]!.style.stroke = COLOURS[this.next]!;
    this.vib = new Vibration(visibleFrequency(hz(midi)), tauFromT60(VOICING[i.id].t60) * 0.9);
    this.vib.excite(performance.now(), strength, position);
    this.kick = strength;
    this.confetti.burst(mix(this.x[0], this.x[1], position), this.rest, strength);
    pluck({ instrument: i.id, midi, strength, position });
  }

  /** `t`: 0 out of sight below, 1 in place. */
  show(t: number, now: number, dt: number): void {
    const { W, H, unit, x } = this;
    // The hands arrive a little before the sheet fills the window, then the edge goes on up and away.
    const y = mix(H + 60 * unit, this.rest, soft(part(t, 0, 0.86)));
    const away = into(part(t, 0.74, 1));
    if (t >= 1 && !this.tight) {
      this.tight = true;
      this.play(0.5, 0.9, false);
    } else if (t < 0.8) this.tight = false;
    // Its weight pulls the middle down until it is tight.
    const sag = Math.sin(Math.min(1, t / 0.86) * Math.PI) * Math.min(H * 0.11, W * 0.12);
    this.vib.prune(now);
    this.kick *= Math.exp(-dt * 6);
    const p: Pt[] = [];
    for (let k = 0; k <= 40; k++) {
      const f = k / 40;
      p.push({ x: mix(x[0], x[1], f), y: y + sag * 4 * f * (1 - f) + this.vib.offset(f, now) * Math.min(40 * unit, W * 0.05) });
    }
    for (const l of this.lines) l.setAttribute('d', path(p));
    const droop = sag * 0.7;
    const up = -away * (this.rest + 60 * unit);
    const edge = p.map((q) => ({ x: q.x, y: q.y + up }));
    this.sheet.setAttribute('d', `M-20 ${H + 20}V${y + droop + up}Q${x[0] * 0.5} ${y + droop * 0.9 + up} ${x[0]} ${edge[0]!.y}${path(edge).replace('M', 'L')}Q${W - x[0] * 0.5} ${y + droop * 0.9 + up} ${W + 20} ${y + droop + up}V${H + 20}Z`);
    this.hands.forEach((h, i) => {
      const ox = (i ? 1 - PINCH.x : PINCH.x) * ART_W * this.scale;
      const oy = PINCH.y * 2560 * this.scale;
      const turn = (i ? 1 : -1) * (this.kick * 5 * Math.sin(now / 38) + Math.sin(now / 1100) * 1.2 - (1 - t) * 10);
      h.style.transformOrigin = `${ox}px ${oy}px`;
      h.style.transform = `translate(${x[i]! - ox}px, ${y - oy}px) rotate(${turn.toFixed(2)}deg)`;
    });
    this.inner.style.translate = `0 ${(y - this.rest).toFixed(1)}px`;
    this.confetti.draw(dt, W, H);
  }
}
