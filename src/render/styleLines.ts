/**
 * How each playing style looks (PLAN.md, Playing styles: Look): which lines a string is drawn with and how each one
 * sits beside the string's own curve (the first line is the lowest note's). Plain numbers, no canvas; tested in tests/unit/styleLines.test.ts.
 */
import type { StyleId } from '../model/styles';

export interface StyleLine {
  /** Sideways distance from the string's curve at x (0..1 along it), CSS pixels. */
  offset(x: number): number;
  /** Brightness, 0..1. */
  alpha: number;
}

export interface StyleLook {
  lines: StyleLine[];
  /** Width of the glow, colour and core lines, times normal. */
  width: number;
  /** Extra bloom, 0..1 (Drone: breathing). */
  bloom: number;
  /** A small still mark at the middle (Harmonic). */
  midpoint: boolean;
}

/** An arpeggio's lines at rest, from the lowest note: they look one after another, and each lights up as its note sounds. */
export const ARPEGGIO_REST = [0.75, 0.55, 0.4] as const;
/** One breath of a drone's glow. */
export const BREATH_MS = 4000;

const straight = () => 0;
/** 0 at both ends, 1 along the middle: lines that leave from one anchor and meet at the other. */
const between = (x: number) => Math.min(1, x * 10, (1 - x) * 10);

const dark = () => 0;

/** `amp`: how much the string is swinging now, 0..1. `glow`: how bright each line is from its sound, 0..1. */
export function styleLook(style: StyleId, now: number, amp: number, reducedMotion: boolean, glow: (line: number) => number = dark): StyleLook {
  const base: StyleLook = { lines: [{ offset: straight, alpha: 1 }], width: 1, bloom: 0, midpoint: false };
  switch (style) {
    case 'single':
      return base;
    case 'harmonic':
      return { ...base, midpoint: true };
    case 'tremolo': {
      // A fine shiver, stronger while it sounds; with reduced motion the same ripple, standing still.
      const size = reducedMotion ? 1.2 : 1 + 2 * amp;
      const phase = reducedMotion ? 0 : (now / 1000) * Math.PI * 2 * 5;
      return { ...base, lines: [{ offset: (x) => size * between(x) * Math.sin(x * Math.PI * 24 + phase), alpha: 1 }] };
    }
    case 'double':
      return { ...base, lines: [-3, 3].map((d) => ({ offset: (x: number) => d * between(x), alpha: 1 })) };
    case 'chord':
      return { ...base, lines: [-9, 0, 9].map((d) => ({ offset: (x: number) => d * x, alpha: 1 })) };
    case 'arpeggio':
      return { ...base, lines: [-9, 0, 9].map((d, i) => ({ offset: (x: number) => d * x, alpha: ARPEGGIO_REST[i]! + (1 - ARPEGGIO_REST[i]!) * glow(i) })) };
    case 'drone':
      return { ...base, width: 1.9, bloom: reducedMotion ? 0.15 : 0.15 + 0.15 * Math.sin((now / BREATH_MS) * Math.PI * 2) };
  }
}
