/** What is remembered on the device: nonsense and blocked storage mean the defaults, never an error. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as choices from '../../src/ui/choiceStore';

const kept = new Map<string, string>();
const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
afterEach(() => {
  kept.clear();
  vi.unstubAllGlobals();
});

const { themeChoice, volumeChoice, scaleChoice, octaveChoice, styleChoice, fingerModeChoice, handToolsChoice, handLinesChoice, cameraChoice, guideSeen } = choices;
const DEFAULTS = [
  [themeChoice, 'auto'],
  [volumeChoice, 1],
  [scaleChoice, 'pentatonic'],
  [octaveChoice, 0],
  [styleChoice, 'single'],
  [fingerModeChoice, false],
  [handToolsChoice, false],
  [handLinesChoice, true],
  [cameraChoice, null],
  [guideSeen, false],
] as const;

describe('remembered choices', () => {
  it('nothing stored: the defaults', () => {
    vi.stubGlobal('window', { localStorage: storage });
    for (const [c, d] of DEFAULTS) expect(c.load()).toBe(d);
  });

  it('come back as they were saved', () => {
    vi.stubGlobal('window', { localStorage: storage });
    const trip = <T>(c: choices.Stored<T>, v: T) => {
      c.save(v);
      expect(c.load()).toBe(v);
    };
    trip(themeChoice, 'light');
    trip(volumeChoice, 0);
    trip(volumeChoice, 0.35);
    trip(scaleChoice, 'minor');
    trip(octaveChoice, -1);
    trip(styleChoice, 'chord');
    trip(fingerModeChoice, true);
    trip(handToolsChoice, true);
    trip(handLinesChoice, false);
    trip(cameraChoice, 'abc');
    trip(guideSeen, true);
  });

  it('a value that makes no sense is ignored', () => {
    vi.stubGlobal('window', { localStorage: { ...storage, getItem: () => 'purple' } });
    for (const [c, d] of DEFAULTS) if (c !== cameraChoice) expect(c.load()).toBe(d);
    for (const raw of ['', ' ', '-0.1', '1.01', 'NaN', 'Infinity', '7']) {
      vi.stubGlobal('window', { localStorage: { ...storage, getItem: () => raw } });
      expect(volumeChoice.load(), raw).toBe(1);
      expect(octaveChoice.load(), raw).toBe(0);
    }
  });

  it('blocked storage: the defaults, and saving does nothing', () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new Error('blocked');
      },
    });
    for (const [c, d] of DEFAULTS) {
      expect(c.load()).toBe(d);
      expect(() => (c as choices.Stored<unknown>).save(d)).not.toThrow();
    }
  });
});
