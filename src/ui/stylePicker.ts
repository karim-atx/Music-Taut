/**
 * The playing style control (PLAN.md, Playing styles): one button with the current style that opens the seven
 * choices. Tap it, or (the phone is propped up) point at it for a moment, then at a choice. It sits on the camera
 * image, because a pointing finger cannot reach the room above and below it. The list closes after a choice, on a
 * tap elsewhere, on Escape, or by itself when nobody chooses.
 */
import { DWELL, DwellSelector, type DwellTarget } from '../gestures/dwell';
import { STYLES, isStyleId, playingStyle, type StyleId } from '../model/styles';
import { styleIcon } from './styleIcons';

/** Opened by pointing or tapping and left alone this long: it closes, so an accidental opening never stays in the way. */
export const STYLE_LIST_IDLE_MS = 8000;

type Key = StyleId | 'toggle';

export class StylePicker {
  private readonly toggle: HTMLButtonElement;
  private readonly list: HTMLElement;
  private readonly dwell = new DwellSelector<Key>({ dwellMs: DWELL.pickMs, repeatMs: 0 });
  private current: StyleId = 'single';
  private lastUse = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly onPick: (style: StyleId, now: number) => void,
    /** Only one popover at a time: closes the others. */
    private readonly onOpen: () => void = () => {},
  ) {
    this.list = document.createElement('div');
    this.list.id = 'style-list';
    this.list.className = 'style-list';
    this.list.setAttribute('role', 'group');
    this.list.setAttribute('aria-label', 'Playing styles');
    this.list.hidden = true;
    for (const s of STYLES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.style = s.id;
      b.innerHTML = `${styleIcon(s.id)}<span class="style-text"><span class="style-name">${s.name}</span><span class="style-hint">${s.hint}</span></span>`;
      b.addEventListener('click', () => this.pick(s.id, performance.now()));
      this.list.append(b);
    }
    this.toggle = document.createElement('button');
    this.toggle.type = 'button';
    this.toggle.id = 'style-button';
    this.toggle.setAttribute('aria-controls', 'style-list');
    this.toggle.addEventListener('click', () => (this.isOpen ? this.close() : this.open(performance.now())));
    root.append(this.list, this.toggle);
    this.show('single');
    this.setOpen(false);
    document.addEventListener('pointerdown', (e) => {
      if (this.isOpen && !root.contains(e.target as Node)) this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.isOpen) return;
      this.close();
      this.toggle.focus();
    });
  }

  get isOpen(): boolean {
    return !this.list.hidden;
  }

  get element(): HTMLElement {
    return this.root;
  }

  /** Shows the style new strings get. */
  show(style: StyleId): void {
    this.current = style;
    const s = playingStyle(style);
    this.toggle.innerHTML = `${styleIcon(style)}<span>${s.name}</span>`;
    this.toggle.setAttribute('aria-label', `Playing style: ${s.name}. Change it`);
    for (const b of this.list.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.style === style));
  }

  setHidden(hidden: boolean): void {
    this.root.hidden = hidden;
    if (hidden) this.close();
  }

  open(now: number): void {
    this.lastUse = now;
    this.onOpen();
    this.setOpen(true);
  }

  close(): void {
    this.setOpen(false);
  }

  private setOpen(open: boolean): void {
    this.list.hidden = !open;
    this.root.classList.toggle('open', open);
    this.toggle.setAttribute('aria-expanded', String(open));
  }

  private pick(style: StyleId, now: number): void {
    if (this.list.contains(document.activeElement)) this.toggle.focus({ preventScroll: true });
    this.close();
    if (style !== this.current) this.onPick(style, now);
  }

  /** Every drawn frame: the pointing fingertip (canvas pixels), or null. `box` gives an element's canvas-pixel box. */
  point(now: number, tip: { x: number; y: number } | null, box: (el: HTMLElement) => Omit<DwellTarget<Key>, 'key'>): void {
    if (this.root.hidden) {
      this.dwell.reset();
      return;
    }
    const buttons = [...(this.isOpen ? this.list.querySelectorAll('button') : []), this.toggle];
    // No measuring while nobody points.
    const targets = tip ? buttons.map((b) => ({ key: this.keyOf(b), ...box(b) })) : [];
    const st = this.dwell.update(now, tip, targets);
    for (const b of buttons) {
      const v = this.keyOf(b) === st.hover ? st.progress.toFixed(2) : '0';
      if (b.style.getPropertyValue('--dwell') !== v) b.style.setProperty('--dwell', v);
    }
    if (st.hover) this.lastUse = now;
    if (st.selected === 'toggle') {
      if (this.isOpen) this.close();
      else this.open(now);
    } else if (st.selected) this.pick(st.selected, now);
    if (this.isOpen && now - this.lastUse > STYLE_LIST_IDLE_MS && !this.list.querySelector(':focus-visible')) this.close();
  }

  private keyOf(b: HTMLElement): Key {
    return isStyleId(b.dataset.style) ? b.dataset.style : 'toggle';
  }
}
