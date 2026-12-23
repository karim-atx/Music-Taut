/**
 * The small card at the top while playing: the first-visit guide's steps (guide.ts), or a tip when Taut cannot see
 * well (playTips.ts). It never takes a touch meant for the picture (only its button can be pressed). While a hand or a
 * string is behind it, it goes to the bottom (phones sideways, where there is room), or turns see-through.
 */
import type { GuideStep } from './guide';
import type { PlayTip } from './playTips';

/** How the player plays: that decides the words. */
export type PlayWay = 'hands' | 'touch' | 'mouse';
type Words = readonly [title: string, text: string];

const GUIDE: Record<Exclude<GuideStep, 'style'>, Record<PlayWay, Words>> = {
  pinch: {
    hands: ['Pinch with both hands', 'Touch thumb and index finger, as if holding a thread.'],
    touch: ['Put two fingers down', 'A string appears between them.'],
    mouse: ['Press and drag', 'A string follows the mouse.'],
  },
  stretch: {
    hands: ['Pull your hands apart', 'Longer plays lower. Open your hands to let go.'],
    touch: ['Move them apart', 'Longer plays lower. Lift your fingers to let go.'],
    mouse: ['Keep dragging', 'Longer plays lower. Let go of the button to place it.'],
  },
  flick: {
    hands: ['Now flick it', 'Swing a finger across the string to play it.'],
    touch: ['Now swipe across it', 'One finger across the string plays it.'],
    mouse: ['Now sweep across it', 'Move the mouse over the string to play it.'],
  },
};

const TIP_WORDS: Record<PlayTip, Words> = {
  dark: ['It’s a bit dark', 'Turn on a light, or face a window.'],
  edge: ['Your hand is cut off', 'Move it towards the middle of the picture.'],
  'one-hand': ['Show both hands', 'Step back a little so both fit in the picture.'],
};
const TIP_PICTURE: Record<PlayTip, string> = { dark: 'problem-too-dark', edge: 'problem-show-hands', 'one-hand': 'problem-show-hands' };
const STEPS: readonly GuideStep[] = ['pinch', 'stretch', 'flick'];

/** Phones sideways: the strip at the bottom is as free as the one at the top. */
const SIDEWAYS = '(max-height: 500px) and (orientation: landscape)';

type Pt = { x: number; y: number };
type Box = { x0: number; y0: number; x1: number; y1: number };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class Coach {
  private readonly card = $('coach');
  private readonly picture = $<HTMLImageElement>('coach-picture');
  private readonly button = $<HTMLButtonElement>('coach-button');
  private shown = '';
  private box: Box | null = null;
  private lastLook = 0;
  private low = false;

  constructor(onButton: () => void) {
    this.button.addEventListener('click', onButton);
    window.addEventListener('resize', () => this.place());
  }

  /** Every drawn frame. `style`: the name on the style button now. `skip`: the tip stands in for a guide step, which can still be skipped. */
  show(what: { tip: PlayTip; skip: boolean } | { step: GuideStep; way: PlayWay; style: string } | null): void {
    const key = JSON.stringify(what);
    if (key === this.shown) return;
    this.shown = key;
    this.card.hidden = what === null;
    if (what) {
      const step = 'step' in what ? what.step : null;
      const [title, text] =
        'tip' in what ? TIP_WORDS[what.tip] : what.step === 'style' ? ([`That’s it, you’re playing`, `The “${what.style}” button has chords, drones and more.`] as const) : GUIDE[what.step][what.way];
      $('coach-title').textContent = title;
      $('coach-text').textContent = text;
      const picture = 'tip' in what ? TIP_PICTURE[what.tip] : what.step === 'style' ? null : `step-${what.step}`;
      this.picture.hidden = picture === null;
      if (picture) this.picture.src = `${import.meta.env.BASE_URL}illustrations/${picture}.webp`;
      $('coach-count').textContent = step && step !== 'style' ? `${STEPS.indexOf(step) + 1}/3` : '';
      this.button.hidden = 'tip' in what && !what.skip;
      this.button.textContent = step === 'style' ? 'Got it' : 'Skip';
    }
    this.place();
  }

  /** Messages go below the card (--coach-bottom), and on short upright phones the logo makes room for it. */
  private place(): void {
    const root = document.documentElement;
    root.classList.toggle('coaching', !this.card.hidden);
    if (this.card.hidden) {
      this.box = null;
      root.style.removeProperty('--coach-bottom');
      return;
    }
    const r = this.card.getBoundingClientRect();
    this.box = { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom };
    if (this.low) root.style.removeProperty('--coach-bottom');
    else root.style.setProperty('--coach-bottom', `${Math.ceil(r.bottom)}px`);
  }

  /** Every drawn frame, looked at 5 times a second: what is on screen behind the card (CSS pixels)? */
  behind(now: number, strings: () => readonly (readonly [Pt, Pt])[], hands: () => readonly Box[]): void {
    if (!this.box || now - this.lastLook < 200) return;
    this.lastLook = now;
    this.place();
    const segments = strings();
    const boxes = hands();
    const other: Box = { ...this.box, y0: window.innerHeight - this.box.y1, y1: window.innerHeight - this.box.y0 };
    let covers = this.covers(this.box, segments, boxes);
    if (window.matchMedia(SIDEWAYS).matches ? covers && !this.covers(other, segments, boxes) : this.low) {
      this.low = !this.low;
      this.card.classList.toggle('low', this.low);
      this.place();
      covers = false;
    }
    this.card.classList.toggle('see-through', covers);
  }

  private covers(b: Box, strings: readonly (readonly [Pt, Pt])[], hands: readonly Box[]): boolean {
    const inside = (p: Pt) => p.x > b.x0 - 8 && p.x < b.x1 + 8 && p.y > b.y0 - 8 && p.y < b.y1 + 8;
    return (
      hands.some((h) => h.x0 < b.x1 && h.x1 > b.x0 && h.y0 < b.y1 && h.y1 > b.y0) ||
      strings.some(([p, q]) => Array.from({ length: 21 }, (_, i) => i / 20).some((k) => inside({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k })))
    );
  }
}
