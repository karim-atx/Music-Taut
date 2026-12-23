/** Six singing strings: sweep across them to strum a chord. */
import { VOICING } from '../audio/voicing';
import { instrument, type InstrumentId } from '../model/instruments';
import { Vibration, tauFromT60, visibleFrequency } from '../model/vibration';
import { hz, pluck } from './sound';
import { rootUnit } from './stage';

/** Low to high, a C major chord from left to right. */
const SINGERS: { id: InstrumentId; midi: number; y: number; head: string }[] = [
  { id: 'bass', midi: 36, y: 0.62, head: '<rect x="-44" y="-40" width="88" height="80" rx="24" fill="var(--string)"/>' },
  { id: 'oud', midi: 43, y: 0.4, head: '<path d="M0-50C30-44 44-8 40 16 36 44-36 44-40 16-44-8-30-44 0-50Z" fill="var(--string)"/>' },
  { id: 'guitar', midi: 48, y: 0.56, head: '<circle r="43" fill="var(--string)"/>' },
  { id: 'sitar', midi: 55, y: 0.34, head: '<path d="M0-48 13-31 34-34 34-13 48 0 34 13 34 34 13 31 0 48-13 31-34 34-34 13-48 0-34-13-34-34-13-31Z" fill="var(--string)"/>' },
  { id: 'violin', midi: 64, y: 0.52, head: '<path d="M0-50 46 0 0 50-46 0Z" fill="var(--string)"/>' },
  { id: 'harp', midi: 72, y: 0.36, head: '<path d="M0-48 48 38H-48Z" fill="var(--string)" transform="translate(0 -2)"/>' },
];

/** One singer, for the journey (journey.ts) to bring on and off. */
export interface Singer {
  el: HTMLElement;
  id: InstrumentId;
  /** Where the face is along its string: 0 above the top, 1 in place. */
  drop: number;
  /** Plucks it without a sound. */
  shake(strength: number): void;
}
export interface Choir {
  singers: readonly Singer[];
  /** The hello when they first come into view. */
  hello(): void;
  /** Drawn and moving or not. */
  run(on: boolean): void;
}

export function startChoir(root: HTMLElement, calm: boolean): Choir {
  root.innerHTML = SINGERS.map((s) => {
    const drop = s.id === 'harp' ? 8 : 0;
    return `<button type="button" class="singer" data-instrument="${s.id}"><i class="field"></i><svg aria-hidden="true"><path class="edge"/><path class="core"/><g class="head"><g class="shape">${s.head}</g><g transform="translate(0 ${drop})"><circle class="white" cx="-14" cy="-9" r="10"/><circle class="white" cx="14" cy="-9" r="10"/><g class="pupils"><circle cx="-14" cy="-9" r="4.6"/><circle cx="14" cy="-9" r="4.6"/></g><path class="smile" d="M-9 10Q0 21 9 10"/><ellipse class="mouth" cx="0" cy="15" rx="7" ry="2"/></g></g></svg><span>${instrument(s.id).name}</span></button>`;
  }).join('');

  const rows = [...root.children].map((el, i) => {
    const s = SINGERS[i]!;
    const q = (c: string) => el.querySelector(c)!;
    const vib = new Vibration(visibleFrequency(hz(s.midi)) * 0.8, tauFromT60(Math.max(1.6, VOICING[s.id].t60)));
    return { ...s, el: el as HTMLElement, lines: [...el.querySelectorAll('svg > path')], head: q('.head'), pupils: q('.pupils'), mouth: q('.mouth'), smile: q('.smile'), vib, blink: 1000 + i * 700, drop: 1, shake: (strength: number) => vib.excite(performance.now(), strength, 0.4) };
  });
  let cell = 0;
  let h = 0;
  let unit = 1;
  const eye = { x: 0, y: 0 };
  let visible = false;
  let shown = false;
  let running = true;
  /** New size: drawn once even while out of view, so the faces are never seen out of place. */
  let moved = false;

  const sing = (i: number, strength: number, position = 0.4, delay = 0) => {
    const r = rows[i]!;
    setTimeout(() => r.vib.excite(performance.now(), strength, position), delay * 1000);
    pluck({ instrument: r.id, midi: r.midi, strength, position, pan: (i / 5) * 1.2 - 0.6, delay });
  };

  rows.forEach((r, i) => r.el.addEventListener('click', (e) => { if (e.detail === 0 || performance.now() - swept > 250) sing(i, 0.75); }));

  // Horizontal sweeps cross the strings; vertical ones still scroll the page.
  let last: { x: number; t: number } | null = null;
  let swept = -1e9;
  root.addEventListener('pointermove', (e) => {
    const box = root.getBoundingClientRect();
    const x = e.clientX - box.left;
    if (last) {
      const speed = Math.abs(x - last.x) / Math.max(4, e.timeStamp - last.t);
      rows.forEach((_, i) => {
        const line = (i + 0.5) * cell;
        if (last!.x < line !== x < line) {
          swept = performance.now();
          sing(i, Math.min(1, 0.35 + speed * 0.3), Math.min(0.85, Math.max(0.15, (e.clientY - box.top) / h)));
        }
      });
    }
    last = { x, t: e.timeStamp };
  });
  root.addEventListener('pointerleave', () => (last = null));
  root.addEventListener('pointerdown', (e) => {
    // Touch: let the finger glide on to the next string.
    if ((e.target as Element).hasPointerCapture?.(e.pointerId)) (e.target as Element).releasePointerCapture(e.pointerId);
    last = { x: e.clientX - root.getBoundingClientRect().left, t: e.timeStamp };
  });
  window.addEventListener('pointermove', (e) => { eye.x = e.clientX; eye.y = e.clientY; }, { passive: true });

  new ResizeObserver(() => {
    unit = rootUnit();
    cell = root.clientWidth / rows.length;
    h = rows[0]!.lines[0]!.parentElement!.clientHeight; // the string ends on its name plate
    moved = true;
  }).observe(root);
  new IntersectionObserver(([entry]) => {
    visible = entry!.isIntersecting;
    if (entry!.intersectionRatio > 0.5 && running) hello();
  }, { threshold: [0, 0.55] }).observe(root);

  /** A little hello the first time they come into view. */
  const hello = () => {
    if (shown || calm) return;
    shown = true;
    rows.forEach((_, i) => sing(i, 0.5, 0.4, i * 0.09));
  };

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    if (!(visible && running) && !moved) return;
    moved = false;
    const box = root.getBoundingClientRect();
    const size = Math.min(1.35 * unit, cell / 108, h / 250);
    rows.forEach((r, i) => {
      r.vib.prune(now);
      const swing = Math.min(cell * 0.16, 30 * unit) * (calm ? 0.3 : 1);
      const x = (t: number) => cell / 2 + r.vib.offset(t, now) * swing;
      let d = '';
      for (let k = 0; k <= 36; k++) d += `${k ? 'L' : 'M'}${x(k / 36).toFixed(1)} ${((k / 36) * h).toFixed(1)}`;
      for (const l of r.lines) l.setAttribute('d', d);
      const amp = r.vib.amplitude(now);
      const cy = r.y * h * r.drop - (1 - r.drop) * 90 * size;
      const cx = x(r.y);
      const bob = calm ? 0 : Math.sin(now / 700 + i) * 3;
      r.head.setAttribute('transform', `translate(${cx} ${cy + bob}) rotate(${((cx - cell / 2) * 0.5).toFixed(1)}) scale(${(size * (1 + amp * 0.1)).toFixed(3)})`);
      const dx = eye.x - (box.left + (i + 0.5) * cell);
      const dy = eye.y - (box.top + cy);
      const far = Math.max(1, Math.hypot(dx, dy) / 4.2);
      if (now > r.blink) r.blink = now + 2600 + Math.random() * 3000;
      const lid = !calm && r.blink - now > 2480 && r.blink - now < 2600 ? 0.1 : 1;
      r.pupils.setAttribute('transform', `translate(${(dx / far).toFixed(1)} ${(dy / far - 9 * (1 - lid)).toFixed(1)}) scale(1 ${lid})`);
      const open = amp > 0.06;
      r.smile.setAttribute('visibility', open ? 'hidden' : 'visible');
      r.mouth.setAttribute('visibility', open ? 'visible' : 'hidden');
      r.mouth.setAttribute('rx', (7 + amp * 5).toFixed(1));
      r.mouth.setAttribute('ry', (3 + amp * 14).toFixed(1));
    });
  };
  requestAnimationFrame(frame);
  return {
    singers: rows,
    hello,
    run(on) {
      moved ||= on !== running;
      running = on;
    },
  };
}
