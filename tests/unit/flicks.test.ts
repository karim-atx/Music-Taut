import { describe, expect, it } from 'vitest';
import { MainPlayer, type Person } from '../../src/model/players';
import { ease, openHand, play, rng, touches, type Path, type SimString } from '../helpers/flickSim';

const across = (y: number): SimString => ({ a: { x: -3, y }, b: { x: 3, y } });
const upright = (x: number): SimString => ({ a: { x, y: -3 }, b: { x, y: 3 } });
/** The hand's highest point above its index fingertip, palm lengths. */
const TOP = Math.min(...openHand().rel.map((p) => p.y));

interface Case {
  path: Path;
  strings: SimString[];
  until: number;
}
/** Each with chances `r`; lengths in palm lengths, times in ms. */
const SOUND: Record<string, (r: () => number) => Case> = {
  'a finger flick': (r) => {
    const d = 90 + 130 * r();
    const a = 0.5 + 0.4 * r();
    return { path: (t) => ({ x: 0, y: 0, index: { x: 0, y: a * ease(t / d) } }), strings: [across(a * (0.3 + 0.4 * r()))], until: d + 500 };
  },
  'the whole hand over a string': (r) => {
    const d = 180 + 420 * r();
    const a = 3 + 1.5 * r();
    return { path: (t) => ({ x: -a / 2 + a * ease(t / d), y: 0 }), strings: [upright(1.2 * r() - 0.3)], until: d + 500 };
  },
  'the hand down over four strings': (r) => {
    const d = 350 + 500 * r();
    return { path: (t) => ({ x: 0, y: -2.6 + 4.5 * ease(t / d) }), strings: [-0.9, -0.45, 0, 0.45].map(across), until: d + 500 };
  },
  'the hand to and fro': (r) => {
    const f = 0.7 + 0.9 * r();
    const a = 1.4 + 0.8 * r();
    return { path: (t) => ({ x: -a * Math.cos((2 * Math.PI * f * t) / 1000), y: 0 }), strings: [upright(0.4 * r())], until: 3000 };
  },
};
const SILENT: Record<string, (r: () => number) => Case> = {
  'a hand that stops just short': (r) => {
    const d = 120 + 300 * r();
    const a = 0.8 + 1.5 * r();
    const gap = 0.12 + 0.25 * r();
    return { path: (t) => ({ x: 0, y: a + gap - TOP - a * ease(t / d) }), strings: [across(0)], until: d + 500 };
  },
  'a hand resting on the string': (r) => {
    const f = 0.3 + 0.5 * r();
    return { path: (t) => ({ x: 0, y: -TOP + 0.05 * Math.sin((2 * Math.PI * f * t) / 1000) }), strings: [across(0)], until: 3000 };
  },
};

describe('flicks measured as slowly as a phone measures them', () => {
  for (const every of [33, 66, 98]) {
    const timing = { every, late: 60, noise: 0.012 };
    it.each(Object.keys(SOUND))(`%s sounds each string once a pass (every ${every} ms)`, (name) => {
      let due = 0;
      let heard = 0;
      for (let i = 0; i < 12; i++) {
        const c = SOUND[name]!(rng(300 + i));
        due += touches(c.path, c.strings, c.until).length;
        heard += play(c.path, c.strings, c.until, timing, i).length;
      }
      // One sound per pass: neither missed nor repeated.
      expect(heard / due).toBeGreaterThan(0.94);
      expect(heard / due).toBeLessThan(1.04);
    });
    it.each(Object.keys(SILENT))(`%s makes no sound (every ${every} ms)`, (name) => {
      for (let i = 0; i < 12; i++) {
        const c = SILENT[name]!(rng(300 + i));
        expect(play(c.path, c.strings, c.until, timing, i)).toEqual([]);
      }
    });
  }

  it('two fingers one after the other, by themselves, are two notes', () => {
    const path: Path = (t) => ({ x: 0, y: 0, index: { x: 0, y: 0.7 * ease(t / 110) }, middle: { x: 0, y: 0.7 * ease((t - 170) / 110) } });
    for (let i = 0; i < 12; i++) expect(play(path, [across(0.35)], 900, { every: 50, late: 60, noise: 0.012 }, i)).toHaveLength(2);
  });
});

describe('who plays when strings are there already', () => {
  const person = (id: number): Person => ({ id, handIds: [id * 10], centre: { x: 0, y: 0 }, box: { x0: 0, y0: 0, x1: 1, y1: 1 }, lastSeen: 0 });
  it('the only person in view plays at once, without a pinch first (a song, strings drawn by touch)', () => {
    const p = new MainPlayer();
    expect(p.update([person(1)], [], 0, 0)).toEqual([]);
    expect(p.id).toBeNull();
    p.update([person(1)], [], 5, 33);
    expect(p.id).toBe(1);
  });
  it('of two people, the first to pinch', () => {
    const p = new MainPlayer();
    p.update([person(1), person(2)], [], 5, 0);
    expect(p.id).toBeNull();
    p.update([person(1), person(2)], [2], 5, 33);
    expect(p.id).toBe(2);
  });
  it('the player who stepped away and is back plays on; somebody else does not take over by just being there', () => {
    const p = new MainPlayer();
    p.update([person(1)], [1], 0, 0);
    p.update([], [], 3, 100);
    p.update([], [], 3, 100_000);
    expect(p.id).toBeNull();
    p.update([person(2)], [], 3, 100_033);
    expect(p.id).toBeNull();
    p.update([person(1)], [], 3, 100_066);
    expect(p.id).toBe(1);
  });
});
