import { describe, expect, it } from 'vitest';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { MainPlayer, type Person } from '../../src/model/players';
import { loadFixture } from '../helpers/fixtures';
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
      let missed = 0;
      let repeated = 0;
      for (let i = 0; i < 12; i++) {
        const c = SOUND[name]!(rng(300 + i));
        const passes = touches(c.path, c.strings, c.until);
        const got = play(c.path, c.strings, c.until, timing, i);
        due += passes.length;
        // String by string, so a miss on one never hides a repeat on another.
        c.strings.forEach((_, s) => {
          const n = got.filter((g) => g.string === s).length - passes.filter((p) => p.string === s).length;
          if (n < 0) missed -= n;
          else repeated += n;
        });
      }
      expect(missed / due).toBeLessThan(0.06);
      expect(repeated / due).toBeLessThan(0.04);
    });
    it.each(Object.keys(SILENT))(`%s makes no sound (every ${every} ms)`, (name) => {
      for (let i = 0; i < 12; i++) {
        const c = SILENT[name]!(rng(300 + i));
        expect(play(c.path, c.strings, c.until, timing, i)).toEqual([]);
      }
    });
  }

  it('a swipe that starts gently and speeds up is heard as loud as it was meant', () => {
    for (const every of [50, 66, 98])
      for (const gentle of [120, 180])
        for (let i = 0; i < 6; i++) {
          const path: Path = (t) => ({ x: -1.2 + (1.3 * Math.min(t, gentle) + 8 * Math.max(0, Math.min(t, 600) - gentle)) / 1000, y: 0 });
          const got = play(path, [upright(-1.1)], 900, { every, late: 60, noise: 0.012 }, i);
          expect(Math.max(...got.map((g) => g.strength)), `${every} ms, gentle for ${gentle} ms`).toBeGreaterThan(0.2);
          expect(got.length).toBeLessThanOrEqual(3);
        }
  });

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
  it('whoever pinches first takes over from someone who only stood there, without a question; no strings, no player', () => {
    const p = new MainPlayer();
    p.update([person(1)], [], 5, 0);
    expect(p.id).toBe(1);
    expect(p.update([person(1), person(2)], [2], 5, 33)).toEqual([{ type: 'main', personId: 2 }]);
    // Having pinched, 2 stays the player whoever pinches next.
    p.update([person(1), person(2)], [1], 5, 66);
    expect(p.id).toBe(2);
    const q = new MainPlayer();
    q.update([person(1)], [], 5, 0);
    q.update([person(1)], [], 0, 33);
    expect(q.id).toBeNull();
  });
  it('in the app: strings drawn by touch sound under a hand that never pinched', () => {
    const path: Path = (t) => ({ x: -1.5 + 3 * ease(t / 300), y: 0 });
    expect(play(path, [upright(0)], 800, { every: 50, late: 60, noise: 0.012 }, 1)).toHaveLength(1);
  });
});

describe('a real stretch (recordings/stretch, a slow phone)', () => {
  it('is one string: held through two bad frames, no end slips before both hands let go', () => {
    const rec = loadFixture('recordings/stretch');
    const size = { width: rec.source.width, height: rec.source.height };
    const p = new PlayPipeline(() => size);
    p.act({ type: 'picker', instrument: 'guitar' }, 0);
    const seen = rec.frames.flatMap((f) => p.frame({ t: f.t, hands: f.hands, poses: f.poses ?? null, size, mirrored: true, screen: null }).strings.map((e) => (e.type === 'end' ? e.what : e.type)));
    expect(seen.filter((x) => x !== 'note')).toEqual(['created', 'slip', 'slip', 'pinned', 'pinned', 'pinned']);
  });
});
