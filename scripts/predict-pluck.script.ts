/**
 * Predictive plucking, measured (Phase 5): would sounding a pluck one frame early, by extending the fingertips' motion,
 * be worth it? Every training recording is replayed; six virtual strings stand in the picture in several layouts; each
 * rule's early plucks are compared with the plucks the app really makes.
 * - early: how much sooner the early pluck sounds than the real one (the time between two processed frames);
 * - caught: share of real plucks that were announced;
 * - false: early plucks with no real pluck of that string by that hand within 250 ms, per 100 real plucks.
 * The app would silence the real pluck after its early one, so a doubled sound cannot happen; a false one can.
 *   npx vitest run --config scripts/vitest.config.ts predict-pluck
 */
import { it } from 'vitest';
import { palmCentre, palmLength } from '../src/gestures/engine';
import { isFist } from '../src/gestures/pinch';
import { PlayPipeline } from '../src/gestures/pipeline';
import { INDEX_POINT, PluckDetector, crossing, type PluckHand, type PluckString } from '../src/gestures/pluck';
import { GESTURES } from '../src/gestures/config';
import { toSpace, type Pt } from '../src/tracking/space';
import { FINGERTIPS } from '../src/tracking/types';
import { loadFixture } from '../tests/helpers/fixtures';

interface Rule {
  name: string;
  /** How far ahead, in frames. */
  ahead: number;
  /** Slowest move that is trusted, palm lengths per second. */
  minSpeed: number;
  /** Largest turn between the last two moves, degrees. */
  maxTurn: number;
  /** The last move at least this share of the speed before it. */
  keep: number;
  /** Only the pointing index fingertip. */
  pointing?: boolean;
}

const RULES: Rule[] = [
  { name: '1 frame ahead, any move', ahead: 1, minSpeed: 1, maxTurn: 180, keep: 0 },
  { name: '1 frame, steady and straight', ahead: 1, minSpeed: 3, maxTurn: 30, keep: 0.8 },
  { name: '1 frame, fast, straight, speeding up', ahead: 1, minSpeed: 5, maxTurn: 20, keep: 1 },
  { name: 'half a frame, steady and straight', ahead: 0.5, minSpeed: 3, maxTurn: 30, keep: 0.8 },
  { name: 'half a frame, fast, straight, speeding up', ahead: 0.5, minSpeed: 5, maxTurn: 20, keep: 1 },
  { name: 'quarter of a frame, fast, straight, speeding up', ahead: 0.25, minSpeed: 5, maxTurn: 20, keep: 1 },
  { name: 'half a frame, pointing finger only, straight', ahead: 0.5, minSpeed: 3, maxTurn: 30, keep: 0.8, pointing: true },
];

/** Six strings: upright, flat and slanting, at several places. */
const LAYOUTS: PluckString[][] = [0, 1, 2, 3, 4, 5].map((k) =>
  Array.from({ length: 6 }, (_, i) => {
    const u = -0.6 + 0.2 * i + 0.033 * k;
    const [a, b]: [Pt, Pt] =
      k % 3 === 0 ? [{ x: u, y: -0.4 }, { x: u, y: 0.4 }] : k % 3 === 1 ? [{ x: -0.7, y: u * 0.65 }, { x: 0.7, y: u * 0.65 }] : [{ x: u - 0.15, y: -0.4 }, { x: u + 0.15, y: 0.4 }];
    return { id: i, a, b, pluckable: true };
  }),
);

const FILES = ['pinch-test/phone', 'pinch-test/phone-2', 'pinch-test/laptop', 'pinch-test/laptop-2', 'recordings/flick', 'recordings/flick-fast'];
const median = (x: number[]) => (x.length ? [...x].sort((a, b) => a - b)[x.length >> 1]! : NaN);

/** The hands as the engine hands them to the pluck detector, per frame. */
function handsOf(file: string): { t: number; hands: PluckHand[] }[] {
  const rec = loadFixture(file);
  let size = { width: rec.source.width, height: rec.source.height };
  const p = new PlayPipeline(() => size);
  return rec.frames.map((f) => {
    if (f.size) size = { ...f.size };
    const out = p.frame({ t: f.t, hands: f.hands, poses: f.poses ?? null, size, mirrored: rec.source.mirrored, screen: null });
    const pinch = new Map(out.hands.map((h) => [h.id, h.pinch]));
    return {
      t: f.t,
      hands: p.tracked.map((h) => ({
        id: h.id,
        points: [...FINGERTIPS.map((i) => toSpace(h.hand.landmarks[i]!, size)), toSpace(palmCentre(h.hand), size)],
        palm: palmLength(h.hand, size),
        blocked: pinch.get(h.id)!.finger !== null || isFist(h.hand),
        pointing: pinch.get(h.id)!.pointing,
        predicted: h.status !== 'tracked',
      })),
    };
  });
}

function measure(frames: { t: number; hands: PluckHand[] }[], strings: PluckString[], r: Rule): { real: number; early: number[]; wrong: number } {
  const det = new PluckDetector();
  const real: { t: number; hand: number; string: number }[] = [];
  const early: { t: number; hand: number; string: number; ok: boolean }[] = [];
  const past: Map<number, PluckHand>[] = [];
  const times: number[] = [];
  for (const { t, hands } of frames) {
    const now = det.update(hands, strings, t);
    for (const x of now) real.push({ t, hand: x.handId, string: x.stringId });
    const p1 = past.at(-1);
    const p2 = past.at(-2);
    const dt = t - (times.at(-1) ?? t);
    const dt2 = (times.at(-1) ?? t) - (times.at(-2) ?? t);
    for (const h of hands) {
      const a = p1?.get(h.id);
      const b = p2?.get(h.id);
      if (!a || !b || h.blocked || h.predicted || dt <= 0 || dt2 <= 0 || dt > 200 || dt2 > 200) continue;
      h.points.forEach((p, i) => {
        if (r.pointing && !(h.pointing && i === INDEX_POINT)) return;
        const v = { x: (p.x - a.points[i]!.x) / dt, y: (p.y - a.points[i]!.y) / dt };
        const w = { x: (a.points[i]!.x - b.points[i]!.x) / dt2, y: (a.points[i]!.y - b.points[i]!.y) / dt2 };
        const sv = Math.hypot(v.x, v.y);
        const sw = Math.hypot(w.x, w.y);
        if (r.keep > 0 && sv < r.keep * sw) return;
        const turn = sv && sw ? (Math.acos(Math.max(-1, Math.min(1, (v.x * w.x + v.y * w.y) / (sv * sw)))) * 180) / Math.PI : 0;
        if (turn > r.maxTurn) return;
        const to = { x: p.x + v.x * dt * r.ahead, y: p.y + v.y * dt * r.ahead };
        for (const s of strings) {
          if (!crossing(p, to, s.a, s.b)) continue;
          const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
          const across = ((Math.abs((s.b.x - s.a.x) * v.y - (s.b.y - s.a.y) * v.x) / len) * 1000) / h.palm;
          if (across < r.minSpeed) continue;
          // One early pluck per gesture; none right after a real one.
          const near = (x: { t: number; string: number }) => x.string === s.id && t - x.t < 250;
          if (early.some(near) || real.some((x) => near(x) && t - x.t < GESTURES.pluck.lockoutMs + dt)) continue;
          early.push({ t, hand: h.id, string: s.id, ok: false });
        }
      });
    }
    past.push(new Map(hands.map((h) => [h.id, h])));
    times.push(t);
    if (past.length > 2) past.shift();
    if (times.length > 2) times.shift();
  }
  const lead: number[] = [];
  for (const x of real) {
    const e = early.find((q) => !q.ok && q.string === x.string && q.hand === x.hand && q.t < x.t && x.t - q.t <= 250);
    if (!e) continue;
    e.ok = true;
    lead.push(x.t - e.t);
  }
  return { real: real.length, early: lead, wrong: early.filter((e) => !e.ok).length };
}

it('predictive plucking', () => {
  const data = FILES.map(handsOf);
  console.log('rule | real plucks | caught % | median ms earlier | false per 100 real plucks');
  for (const r of RULES) {
    let real = 0;
    let wrong = 0;
    const early: number[] = [];
    for (const frames of data) for (const strings of LAYOUTS) {
      const m = measure(frames, strings, r);
      real += m.real;
      wrong += m.wrong;
      early.push(...m.early);
    }
    console.log(`${r.name} | ${real} | ${((100 * early.length) / real).toFixed(0)} | ${median(early).toFixed(0)} | ${((100 * wrong) / real).toFixed(1)}`);
  }
});
