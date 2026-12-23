/**
 * The selected string's menu (PLAN.md, Touch and mouse): Mute, Style, Instrument and Delete, near the string and
 * never over it. Style and Instrument swap the four buttons for the choices.
 */
import type { Rect } from '../gestures/touch';
import { INSTRUMENTS, type InstrumentId } from '../model/instruments';
import { noteName } from '../model/pitch';
import type { TautString } from '../model/strings';
import { STYLES, playingStyle, type StyleId } from '../model/styles';
import type { Pt } from '../tracking/space';
import { placeMenu } from './menuPlacement';
import { styleIcon } from './styleIcons';

export type StringMenuChoice = { type: 'mute' } | { type: 'delete' } | { type: 'style'; style: StyleId } | { type: 'instrument'; instrument: InstrumentId };

const icon = (d: string) =>
  `<svg class="line-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const MUTE = icon('<path d="M4 9V15H8L13 19V5L8 9Z"/><path d="M17 9.5L22 14.5M22 9.5L17 14.5"/>');
const BIN = icon('<path d="M4 7H20M9 7V4H15V7M6 7L7 20H17L18 7M10 11V16M14 11V16"/>');
const NOTE = icon('<path d="M9 17V5L19 3V15"/><circle cx="6.5" cy="17" r="2.5"/><circle cx="16.5" cy="15" r="2.5"/>');
const BACK = icon('<path d="M14 6L8 12L14 18"/>');

export class StringMenu {
  private view: 'main' | 'style' | 'instrument' = 'main';
  private id: number | null = null;
  private shown = '';
  private placed = '';

  constructor(
    private readonly root: HTMLElement,
    private readonly onChoice: (id: number, c: StringMenuChoice) => void,
  ) {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
    });
  }

  /** The selected string, or null. */
  get selected(): number | null {
    return this.id;
  }

  open(id: number): void {
    this.id = id;
    this.view = 'main';
    this.shown = '';
  }

  close(): void {
    this.id = null;
    this.root.hidden = true;
  }

  /**
   * Every drawn frame: the selected string (null once it is gone) and its ends on screen (CSS pixels). `hide` while it
   * is being dragged; the string stays selected.
   */
  update(s: TautString | null, seg: readonly [Pt, Pt] | null, hide: boolean, screen: Rect, avoid: () => Rect[]): void {
    if (this.id === null) return;
    if (!s || s.id !== this.id || s.state !== 'pinned') return this.close();
    this.root.hidden = hide || !seg;
    if (hide || !seg) return;
    const content = `${s.id} ${this.view} ${s.instrument} ${s.style} ${s.note}`;
    if (content !== this.shown) {
      this.shown = content;
      this.placed = '';
      this.render(s);
    }
    const place = [...seg.flatMap((p) => [Math.round(p.x), Math.round(p.y)]), Math.round(screen.x1), Math.round(screen.y1)].join();
    if (place === this.placed) return;
    this.placed = place;
    const at = placeMenu(seg[0], seg[1], { w: this.root.offsetWidth, h: this.root.offsetHeight }, screen, avoid());
    this.root.style.left = `${Math.round(at.x)}px`;
    this.root.style.top = `${Math.round(at.y)}px`;
  }

  private render(s: TautString): void {
    const focused = this.root.contains(document.activeElement);
    const name = INSTRUMENTS.find((i) => i.id === s.instrument)!.name;
    this.root.setAttribute('aria-label', `${name} string, ${noteName(s.note, s.scale)}, ${playingStyle(s.style).name}`);
    this.root.dataset.view = this.view;
    const button = (html: string, act: () => void, attrs: Record<string, string> = {}) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = html;
      for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
      b.addEventListener('click', act);
      return b;
    };
    const label = (t: string) => `<span>${t}</span>`;
    const go = (view: 'main' | 'style' | 'instrument') => () => {
      this.view = view;
      this.shown = '';
    };
    const choose = (c: StringMenuChoice) => () => {
      this.view = 'main';
      this.shown = '';
      this.onChoice(s.id, c);
    };
    const back = () => button(BACK + label('Back'), go('main'));
    const items =
      this.view === 'main'
        ? [
            button(MUTE + label('Mute'), choose({ type: 'mute' })),
            button(styleIcon(s.style) + label('Style'), go('style')),
            button(NOTE + label('Instrument'), go('instrument')),
            button(BIN + label('Delete'), choose({ type: 'delete' }), { class: 'delete' }),
          ]
        : this.view === 'style'
          ? [...STYLES.map((x) => button(styleIcon(x.id) + label(x.name), choose({ type: 'style', style: x.id }), { 'aria-pressed': String(x.id === s.style), 'data-style': x.id })), back()]
          : [...INSTRUMENTS.map((x) => button(label(x.name), choose({ type: 'instrument', instrument: x.id }), { 'aria-pressed': String(x.id === s.instrument), 'data-instrument': x.id })), back()];
    this.root.replaceChildren(...items);
    if (focused) items[0]!.focus({ preventScroll: true });
  }
}
