/**
 * What the player chose, remembered on this device (localStorage). Reading and writing are wrapped: blocked storage,
 * or a value this version does not know, just means the default, and the choice still applies until the page closes.
 */
import { SCALES, type ScaleId } from '../model/pitch';
import { DEFAULT_STYLE, isStyleId, type StyleId } from '../model/styles';

export interface Stored<T> {
  load(): T;
  save(value: T): void;
}

/** `parse` gives undefined for a value that makes no sense. */
function stored<T>(key: string, fallback: T, parse: (raw: string) => T | undefined, format: (value: T) => string = String): Stored<T> {
  return {
    load() {
      try {
        const raw = window.localStorage.getItem(key);
        return raw === null ? fallback : (parse(raw) ?? fallback);
      } catch {
        return fallback;
      }
    },
    save(value) {
      try {
        window.localStorage.setItem(key, format(value));
      } catch {
        // Not stored: it still applies until the page is closed.
      }
    },
  };
}

const flag = (key: string, fallback: boolean) =>
  stored(key, fallback, (raw) => (raw === '1' ? true : raw === '0' ? false : undefined), (on) => (on ? '1' : '0'));

const oneOf = <T extends string>(key: string, values: readonly T[], fallback: T) => stored<T>(key, fallback, (raw) => values.find((v) => v === raw));

const numberIn = (key: string, min: number, max: number, fallback: number) =>
  stored(key, fallback, (raw) => {
    const n = raw.trim() === '' ? NaN : Number(raw);
    return n >= min && n <= max ? n : undefined;
  });

export const THEMES = ['auto', 'light', 'dark'] as const;
export type ThemeChoice = (typeof THEMES)[number];
/** Also read by public/theme.js. */
export const themeChoice = oneOf('taut.theme', THEMES, 'auto');

/** 0 to 1. */
export const volumeChoice = numberIn('taut.volume', 0, 1, 1);

export const scaleChoice = oneOf('taut.scale', Object.keys(SCALES) as ScaleId[], 'pentatonic');
/** Whole octaves lower or higher. */
export const octaveChoice = stored<number>('taut.octave', 0, (raw) => [-1, 0, 1].find((n) => String(n) === raw));

export const styleChoice = stored<StyleId>('taut.style', DEFAULT_STYLE, (raw) => (isStyleId(raw) ? raw : undefined));

/** On: the fingers pinched choose the instrument. Off (the default): the instrument picker does. */
export const fingerModeChoice = flag('taut.fingerMode', false);

/**
 * Hand tools (mute, move and re-tune with one hand): off until the player turns them on. They have only been checked
 * on recordings, none of them real playing with strings on screen (PLAN.md, One-hand tools).
 */
export const handToolsChoice = flag('taut.handTools', false);

/** The lines and dots drawn on the hands while playing (a video has its own switch, src/record). */
export const handLinesChoice = flag('taut.handLines', true);

/** The camera the player chose (the browser's own id for it), or null for the front camera. */
export const cameraChoice = stored<string | null>('taut.camera', null, (raw) => raw || undefined, (id) => id ?? '');

/** The first-visit guide was finished or skipped. */
export const guideSeen = flag('taut.guide', false);
