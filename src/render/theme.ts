/** Canvas colours, read from the CSS tokens so light and dark mode stay in one place. */
import { INSTRUMENTS, type InstrumentId } from '../model/instruments';
import type { ColourKey, ColourMix } from '../model/handColour';

export interface CanvasTheme {
  mode: 'dark' | 'light';
  background: string;
  ink: string;
  muted: string;
  /** Fill drawn over the camera image: darkens it (dark) or washes it out (light). */
  cameraWash: string;
  /** Memphis ink outline and paper, for tags drawn on the canvas. */
  memphisInk: string;
  memphisPaper: string;
  /** String colour per instrument, for this mode (PLAN.md instrument table and light-mode tokens). */
  instrument: Record<InstrumentId, string>;
}

export function readTheme(): CanvasTheme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const light = document.documentElement.dataset.theme === 'light';
  const mode = light ? 'light' : 'dark';
  return {
    mode,
    background: v('--color-bg'),
    ink: v('--color-ink'),
    muted: v('--color-muted'),
    cameraWash: v('--camera-wash'),
    memphisInk: v('--memphis-ink') || '#1d1b3a',
    memphisPaper: v('--memphis-paper') || '#fff4e2',
    instrument: Object.fromEntries(INSTRUMENTS.map((i) => [i.id, i.colour[mode]])) as Record<InstrumentId, string>,
  };
}

/** Calls `cb` with a fresh theme whenever light and dark change (src/ui/theme.ts). */
export function onThemeChange(cb: (t: CanvasTheme) => void): void {
  new MutationObserver(() => cb(readTheme())).observe(document.documentElement, { attributeFilter: ['data-theme'] });
}

/** Text on an instrument's colour, at least 4.5:1 (the same choice as the palette's selected chip). */
export function textOn(id: InstrumentId, theme: Pick<CanvasTheme, 'mode' | 'memphisInk'>): string {
  if (theme.mode === 'dark') return theme.memphisInk;
  return id === 'violin' || id === 'oud' ? '#FFFFFF' : '#15132B';
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full.slice(0, 6), 16);
  return Number.isNaN(n) ? [128, 128, 128] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** The colour for a key in this theme. */
export function keyColour(key: ColourKey, theme: CanvasTheme): string {
  if (key === 'default') return theme.ink;
  if (key === 'grey') return theme.muted;
  return theme.instrument[key];
}

/** A colour mix (from handColour.ts) as a CSS rgb() string. */
export function mixToCss(mix: ColourMix, theme: CanvasTheme): string {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const [key, w] of Object.entries(mix) as [ColourKey, number][]) {
    const [cr, cg, cb] = hexToRgb(keyColour(key, theme));
    r += cr * w;
    g += cg * w;
    b += cb * w;
  }
  return `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`;
}
