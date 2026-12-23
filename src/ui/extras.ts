/**
 * Songs and the loop (PLAN.md, Songs; Loop): two buttons on the camera image, by tap or by pointing at them for a moment
 * like the style button, the list of songs, and the card at the top while a song is played. What they do is up to the
 * app (`ExtrasHost`).
 */
import { LOOP } from '../audio/looper';
import type { LoopInfo } from '../audio/protocol';
import { DWELL, DwellSelector, type DwellTarget } from '../gestures/dwell';
import { SONGS, SONG_GROUPS, type Song, type SongGroup } from '../model/songs';

export interface ExtrasHost {
  song(song: Song, now: number): void;
  endSong(): void;
  loop(what: 'press' | 'undo' | 'clear', now: number): void;
  /** Only one popover at a time: closes the others. */
  opened(): void;
}

/** Opened and left alone this long, the list closes. */
const LIST_IDLE_MS = 8000;

const icon = (path: string) =>
  `<svg class="line-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const ICON = {
  song: icon('<path d="M9 18V6L19 4V16"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>'),
  loop: icon('<path d="M17 3L21 7L17 11M21 7H8Q3 7 3 12M7 21L3 17L7 13M3 17H16Q21 17 21 12"/>'),
  add: icon('<path d="M12 5V19M5 12H19"/>'),
  play: icon('<path d="M8 5L19 12L8 19Z"/>'),
  undo: icon('<path d="M9 5L4 10L9 15M4 10H14Q20 10 20 15T14 20H10"/>'),
  stop: icon('<rect x="6" y="6" width="12" height="12" rx="2"/>'),
};

/** The loop button in each state: icon, words, and what it says to a screen reader. */
export function loopWords({ state, layers }: Pick<LoopInfo, 'state' | 'layers'>): { icon: keyof typeof ICON; text: string; label: string } {
  switch (state) {
    case 'off':
      return { icon: 'loop', text: 'Loop', label: 'Loop: repeat what you play' };
    case 'ready':
      return { icon: 'loop', text: 'Play…', label: 'The loop starts with your first note. Press to cancel' };
    case 'recording':
      return { icon: 'loop', text: 'Close loop', label: 'Close the loop' };
    case 'playing':
      return layers >= LOOP.layers ? { icon: 'loop', text: `${layers} layers`, label: 'The loop is full' } : { icon: 'add', text: 'Add layer', label: 'Add a layer to the loop' };
    case 'layer-ready':
      return { icon: 'add', text: 'Play…', label: 'The layer starts with your first note. Press to cancel' };
    case 'layering':
      return { icon: 'add', text: `Layer ${layers + 1}`, label: `Recording layer ${layers + 1}. Press to finish it now` };
    case 'paused':
      return { icon: 'play', text: 'Go on', label: 'Play the loop again' };
  }
}

function button(id: string, act: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.id = id;
  b.addEventListener('click', act);
  return b;
}

const el = (id: string) => document.getElementById(id)!;

export class Extras {
  private readonly list = document.createElement('div');
  private readonly rows = document.createElement('div');
  private group: SongGroup = 'english';
  private readonly songs = button('songs-button', () => this.setOpen(!!this.list.hidden));
  private readonly loop = button('loop-button', () => this.host.loop('press', performance.now()));
  private readonly loopUndo = button('loop-undo', () => this.host.loop('undo', performance.now()));
  private readonly loopStop = button('loop-stop', () => this.host.loop('clear', performance.now()));
  private readonly card = el('song-card');
  private readonly dwell = new DwellSelector<string>({ dwellMs: DWELL.pickMs, repeatMs: 0 });
  private lastUse = 0;
  private shownLoop = '';
  private shownCard = '';
  private current: Song | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly host: ExtrasHost,
  ) {
    this.list.id = 'song-list';
    this.list.className = 'song-list';
    this.list.setAttribute('role', 'group');
    this.list.setAttribute('aria-label', 'Songs');
    const tabs = document.createElement('div');
    tabs.className = 'song-tabs';
    for (const g of SONG_GROUPS) {
      const b = button(`songs-${g.id}`, () => this.showGroup(g.id));
      b.textContent = g.name;
      b.dataset.group = g.id;
      tabs.append(b);
    }
    this.rows.className = 'song-rows';
    this.list.append(tabs, this.rows);
    for (const s of SONGS) {
      const b = button(`song-${s.id}`, () => this.choose(s));
      b.innerHTML = `${ICON.song}<span class="style-text"><span class="style-name">${s.name}</span>${s.arabic ? `<span class="style-hint" lang="ar" dir="rtl">${s.arabic}</span>` : `<span class="style-hint">${s.hint}</span>`}</span>`;
      b.dataset.song = s.group;
      this.rows.append(b);
    }
    this.songs.innerHTML = `${ICON.song}<span>Songs</span>`;
    this.songs.setAttribute('aria-controls', 'song-list');
    this.loopUndo.innerHTML = ICON.undo;
    this.loopUndo.setAttribute('aria-label', 'Take back the last layer');
    this.loopStop.innerHTML = ICON.stop;
    this.loopStop.setAttribute('aria-label', 'End the loop');
    const row = document.createElement('div');
    row.className = 'loop-row';
    row.append(this.loopUndo, this.loopStop, this.loop);
    root.append(this.list, this.songs, row);
    this.showGroup(this.group);
    this.setOpen(false);
    this.showLoop({ state: 'off', layers: 0 });
    el('song-again').addEventListener('click', () => this.current && this.choose(this.current));
    el('song-end').addEventListener('click', () => this.host.endSong());
    document.addEventListener('pointerdown', (e) => {
      if (this.isOpen && !root.contains(e.target as Node)) this.setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.isOpen) return;
      this.setOpen(false);
      this.songs.focus();
    });
  }

  get element(): HTMLElement {
    return this.root;
  }

  get isOpen(): boolean {
    return !this.list.hidden;
  }

  close(): void {
    this.setOpen(false);
  }

  private setOpen(open: boolean): void {
    if (open) {
      this.lastUse = performance.now();
      this.host.opened();
    }
    this.list.hidden = !open;
    this.root.classList.toggle('open', open);
    this.songs.setAttribute('aria-expanded', String(open));
  }

  private showGroup(group: SongGroup): void {
    this.group = group;
    this.lastUse = performance.now();
    for (const b of this.list.querySelectorAll<HTMLButtonElement>('[data-group]')) b.setAttribute('aria-pressed', String(b.dataset.group === group));
    for (const b of this.rows.querySelectorAll<HTMLButtonElement>('[data-song]')) b.hidden = b.dataset.song !== group;
  }

  setHidden(hidden: boolean): void {
    this.root.hidden = hidden;
    if (hidden) this.setOpen(false);
  }

  private choose(song: Song): void {
    this.setOpen(false);
    this.current = song;
    this.host.song(song, performance.now());
  }

  /** The loop's button, and beside it the two that are only there with a loop. Songs wait until it is over. */
  showLoop(l: Pick<LoopInfo, 'state' | 'layers'>): void {
    const key = `${l.state} ${l.layers}`;
    if (key === this.shownLoop) return;
    this.shownLoop = key;
    const w = loopWords(l);
    this.loop.innerHTML = `${ICON[w.icon]}<span>${w.text}</span>`;
    this.loop.setAttribute('aria-label', w.label);
    this.loop.dataset.state = l.state;
    this.loop.disabled = l.state === 'playing' && l.layers >= LOOP.layers;
    const focused = document.activeElement;
    this.loopStop.hidden = l.layers === 0;
    this.loopUndo.hidden = l.layers < 2 && l.state !== 'layering';
    this.songs.hidden = l.state !== 'off';
    if (l.state !== 'off') this.setOpen(false);
    if ((focused === this.loopStop && this.loopStop.hidden) || (focused === this.loopUndo && this.loopUndo.hidden)) this.loop.focus({ preventScroll: true });
  }

  /** Every drawn frame: how far through its round the loop is. */
  progress(share: number): void {
    const v = share.toFixed(2);
    if (this.loop.style.getPropertyValue('--at') !== v) this.loop.style.setProperty('--at', v);
  }

  /** The card at the top: the song being played, or the one just finished; null hides it. */
  showSong(s: { song: Song; at: number; done: boolean } | null): void {
    const key = s ? `${s.song.id} ${s.at} ${s.done}` : '';
    if (key === this.shownCard) return;
    const before = this.shownCard;
    this.shownCard = key;
    this.card.hidden = !s;
    if (s) {
      const total = s.song.notes.length;
      if (!before.startsWith(`${s.song.id} `) || s.done || before.endsWith('true')) {
        el('song-title').textContent = s.done ? 'You played it!' : s.song.name;
        el('song-text').textContent = s.done ? 'The strings are yours now. Play on.' : 'Flick the string that glows.';
        el('song-again').hidden = !s.done;
        el('song-end').textContent = s.done ? 'Done' : 'End';
      }
      const bar = el('song-progress') as HTMLProgressElement;
      bar.max = total;
      bar.value = s.at;
    }
    this.place();
  }

  /** Messages go below the card, as below the guide's (ui/coach.ts). */
  place(): void {
    const root = document.documentElement;
    if (!this.card.hidden) {
      root.classList.add('coaching');
      root.style.setProperty('--coach-bottom', `${Math.ceil(this.card.getBoundingClientRect().bottom)}px`);
    } else {
      root.classList.remove('coaching');
      root.style.removeProperty('--coach-bottom');
    }
  }

  /** Every drawn frame: the pointing fingertip (canvas pixels), or null. `box` gives an element's canvas-pixel box. */
  point(now: number, tip: { x: number; y: number } | null, box: (el: HTMLElement) => Omit<DwellTarget<string>, 'key'>): void {
    const shown = [
      ...(this.root.hidden ? [] : [...(this.isOpen ? this.list.querySelectorAll('button') : []), this.songs, this.loop, this.loopUndo, this.loopStop]),
      ...(this.card.hidden ? [] : this.card.querySelectorAll('button')),
    ].filter((b) => !b.hidden && !b.disabled);
    // No measuring while nobody points.
    const st = this.dwell.update(now, tip, tip ? shown.map((b) => ({ key: b.id, ...box(b) })) : []);
    for (const b of shown) {
      const v = b.id === st.hover ? st.progress.toFixed(2) : '0';
      if (b.style.getPropertyValue('--dwell') !== v) b.style.setProperty('--dwell', v);
    }
    if (st.hover) this.lastUse = now;
    if (st.selected) shown.find((b) => b.id === st.selected)?.click();
    if (this.isOpen && now - this.lastUse > LIST_IDLE_MS && !this.list.querySelector(':focus-visible')) this.setOpen(false);
  }
}
