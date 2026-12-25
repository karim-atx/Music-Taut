/**
 * Flicks with a known answer: a real hand's shape moved along exact paths over strings, measured the way a phone
 * measures it (every 33 to 100 ms, a little noisy, the result some time late), and played through the app's own
 * pipeline. What sounded is compared with what should have. Not a recording of anyone's play.
 */
import { PlayPipeline } from '../../src/gestures/pipeline';
import { fromSpace, toSpace, type Pt } from '../../src/tracking/space';
import type { HandFrame, Point3 } from '../../src/tracking/types';
import { loadFixture } from './fixtures';

export const SIZE = { width: 640, height: 480 };

/** A repeatable random number source (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let shape: { hand: HandFrame; rel: Pt[]; palm: number } | null = null;
/** An open hand from the "still" recording: landmarks relative to its index fingertip, in palm lengths. */
export function openHand(): { hand: HandFrame; rel: Pt[]; palm: number } {
  if (shape) return shape;
  const rec = loadFixture('recordings/still');
  const hand = rec.frames.filter((f) => f.hands.length === 1)[20]!.hands[0]!;
  const size = { width: rec.source.width, height: rec.source.height };
  const p = hand.landmarks.map((q) => toSpace(q, size));
  const palm = Math.hypot(p[0]!.x - p[9]!.x, p[0]!.y - p[9]!.y);
  return (shape = { hand, palm, rel: p.map((q) => ({ x: (q.x - p[8]!.x) / palm, y: (q.y - p[8]!.y) / palm })) });
}

/** Where the hand is at a moment: its index fingertip at rest, and how far the index and middle fingers themselves are bent, palm lengths. */
export interface Pose {
  x: number;
  y: number;
  index?: Pt;
  middle?: Pt;
}
export type Path = (t: number) => Pose;

export const PALM = 0.13;
/** Smooth start and stop, 0..1. */
export const ease = (u: number): number => {
  const v = Math.min(1, Math.max(0, u));
  return v * v * v * (10 - 15 * v + 6 * v * v);
};

/** The landmarks in camera space for a pose. The index finger's bend is shared out along its joints. */
export function pointsAt(pose: Pose): Pt[] {
  const { rel } = openHand();
  const share: Record<number, number> = { 6: 0.25, 7: 0.65, 8: 1, 10: 0.25, 11: 0.65, 12: 1 };
  return rel.map((r, i) => {
    const bend = i <= 8 ? pose.index : pose.middle;
    const k = bend ? (share[i] ?? 0) : 0;
    return { x: (pose.x + r.x + (bend?.x ?? 0) * k) * PALM, y: (pose.y + r.y + (bend?.y ?? 0) * k) * PALM };
  });
}

export interface SimString {
  a: Pt;
  b: Pt;
}
export interface Sound {
  /** Index into the strings. */
  string: number;
  /** When it is heard, ms (as soon as the measurement is there, or at its own time if that is later). */
  heard: number;
  strength: number;
}

export interface Timing {
  /** Time between measurements, ms, varying by ±15%. */
  every: number;
  /** A measurement's result comes this much later, ms. */
  late: number;
  /** Noise of each landmark, palm lengths. */
  noise: number;
}

/** Plays `path` (ms, from 0 to `until`) over the strings. The first second is a still hand before it starts. */
export function play(path: Path, strings: readonly SimString[], until: number, timing: Timing, seed: number): Sound[] {
  const rand = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const { hand } = openHand();
  const p = new PlayPipeline(() => SIZE);
  const ids = strings.map((s) => {
    const r = p.act({ type: 'make', a: { x: s.a.x * PALM, y: s.a.y * PALM }, b: { x: s.b.x * PALM, y: s.b.y * PALM }, palm: PALM, instrument: 'guitar' }, 0);
    return r.strings.find((e) => e.type === 'pinned')?.type === 'pinned' ? p.engine.board.strings[p.engine.board.strings.length - 1]!.id : -1;
  });
  const out: Sound[] = [];
  const lead = 1000;
  for (let t = rand() * timing.every; t < lead + until; t += timing.every * (0.85 + 0.3 * rand())) {
    const pts = pointsAt(path(Math.max(0, t - lead)));
    const landmarks: Point3[] = pts.map((q, i) => {
      const n = fromSpace({ x: q.x + gauss() * timing.noise * PALM, y: q.y + gauss() * timing.noise * PALM }, SIZE);
      return { x: n.x, y: n.y, z: hand.landmarks[i]!.z };
    });
    const o = p.frame({ t, hands: [{ ...hand, landmarks }], poses: null, size: SIZE, mirrored: true, screen: null });
    for (const k of o.plucks) out.push({ string: ids.indexOf(k.stringId), heard: Math.max(t + timing.late, k.at) - lead, strength: k.strength });
  }
  return out;
}

/** When the path first takes one of the six plucking points over each string (exact, 1 ms steps), per pass over it. */
export function touches(path: Path, strings: readonly SimString[], until: number, apart = 250): { string: number; at: number; direction: number; speed: number }[] {
  const TIPS = [4, 8, 12, 16, 20];
  const side = (q: Pt, s: SimString) => (s.b.x - s.a.x) * (q.y / PALM - s.a.y) - (s.b.y - s.a.y) * (q.x / PALM - s.a.x);
  const within = (q: Pt, s: SimString) => {
    const dx = s.b.x - s.a.x;
    const dy = s.b.y - s.a.y;
    const u = ((q.x / PALM - s.a.x) * dx + (q.y / PALM - s.a.y) * dy) / (dx * dx + dy * dy);
    return u >= 0 && u <= 1;
  };
  const points = (t: number) => {
    const p = pointsAt(path(t));
    const palm = [0, 5, 9, 13, 17].reduce((c, i) => ({ x: c.x + p[i]!.x / 5, y: c.y + p[i]!.y / 5 }), { x: 0, y: 0 });
    return [...TIPS.map((i) => p[i]!), palm];
  };
  const out: { string: number; at: number; direction: number; speed: number; last: number }[] = [];
  let before = points(0);
  for (let t = 1; t <= until; t++) {
    const now = points(t);
    strings.forEach((s, string) => {
      const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
      now.forEach((q, i) => {
        const d0 = side(before[i]!, s);
        const d1 = side(q, s);
        if (d0 === 0 || d0 > 0 === d1 > 0 || !within(q, s)) return;
        const speed = (Math.abs(d1 - d0) / len) * 1000;
        const direction = d1 > d0 ? 1 : -1;
        const mine = [...out].reverse().find((e) => e.string === string);
        if (mine && mine.direction === direction && t - mine.last < apart) {
          mine.last = t;
          mine.speed = Math.max(mine.speed, speed);
        } else out.push({ string, at: t, direction, speed, last: t });
      });
    });
    before = now;
  }
  return out.map(({ last: _l, ...e }) => e);
}
