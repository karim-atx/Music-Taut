/** Bowing a violin string: starts only on a deliberate slide along it, never by accident in the recorded sessions. */
import { describe, expect, it } from 'vitest';
import { BowDetector, type BowEvent } from '../../src/gestures/bow';
import { INDEX_POINT, PluckDetector, type PluckHand, type PluckString } from '../../src/gestures/pluck';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { palmCentre, palmLength } from '../../src/gestures/engine';
import { toSpace } from '../../src/tracking/space';
import { FINGERTIPS, LM, type HandFrame } from '../../src/tracking/types';
import { fixtureNames, loadFixture } from '../helpers/fixtures';
import { SOURCE_640, moved, placed, stringScenario } from '../helpers/synthetic';

const STRING: PluckString = { id: 1, a: { x: -0.5, y: 0 }, b: { x: 0.5, y: 0 }, pluckable: true };
const FAR = { x: 5, y: 5 };
/** Pointing hand, palm 0.1, index tip at (x, y). */
const tip = (x: number, y: number, extra: Partial<PluckHand> = {}): PluckHand => ({ id: 7, points: [FAR, { x, y }, FAR, FAR, FAR, FAR], palm: 0.1, blocked: false, pointing: true, ...extra });

/** Runs a path (time in ms → hand or null) at 30 fps; returns when it bowed and which plucks would sound. */
function run(path: (t: number) => PluckHand | null, ms: number, strings = [STRING], dt = 33) {
  const bow = new BowDetector();
  const pluck = new PluckDetector();
  const events: (BowEvent & { t: number })[] = [];
  let plucks = 0;
  for (let t = 0; t <= ms; t += dt) {
    const h = path(t);
    const hands = h ? [h] : [];
    const p = pluck.update(hands, strings, t);
    events.push(...bow.update(hands, strings, t).map((e) => ({ ...e, t })));
    plucks += p.filter((x) => bow.plucks(x)).length;
  }
  return { moves: events.filter((e) => e.type === 'move'), ends: events.filter((e) => e.type === 'end'), plucks };
}
/** Slides along the string at `speed` palms/s from x0, `y` palms away, with a wobble of `wobble` palms. */
const slide = (speed: number, y = 0.05, wobble = 0, x0 = -0.45) => (t: number) => tip(x0 + (0.1 * speed * t) / 1000, 0.1 * (y + wobble * Math.sin(t / 25)));

describe('bowing', () => {
  it('a fingertip sliding along the string bows it after 0.4 s, louder when faster, without plucking', () => {
    const slow = run(slide(2.5), 1500);
    const fast = run(slide(6), 1000);
    expect(slow.moves[0]!.t).toBeGreaterThanOrEqual(400);
    expect(slow.moves[0]!.t).toBeLessThan(650);
    expect(slow.plucks + fast.plucks).toBe(0);
    const strength = (r: typeof slow) => (r.moves.at(-1) as Extract<BowEvent, { type: 'move' }>).strength;
    expect(strength(fast)).toBeGreaterThan(2 * strength(slow));
  });

  it('a shaky fingertip crossing the string to and fro still bows, and once bowing its wobble does not pluck', () => {
    const bow = new BowDetector();
    const pluck = new PluckDetector();
    let bowing = 0;
    let plucked = 0;
    for (let t = 0; t <= 1200; t += 33) {
      const h = [slide(4, 0, 0.05)(t)];
      const p = pluck.update(h, [STRING], t);
      const moving = bow.update(h, [STRING], t).some((e) => e.type === 'move');
      if (moving) {
        bowing++;
        plucked += p.filter((x) => bow.plucks(x)).length;
      }
    }
    expect(bowing).toBeGreaterThan(15);
    expect(plucked).toBe(0);
  });

  it('the bow may turn round; it stops when the finger rests, leaves the string or stops pointing', () => {
    // 0.9 s one way, then back.
    const there = (t: number) => tip(-0.4 + 0.4 * (t < 900 ? t / 1000 : 1.8 - t / 1000), 0.004);
    expect(run(there, 1600).ends).toHaveLength(0);
    expect(run((t) => slide(4)(Math.min(t, 900)), 1700).ends).toHaveLength(1);
    expect(run((t) => (t < 900 ? slide(4)(t) : tip(-0.09, 0.2)), 1200).ends).toHaveLength(1);
    expect(run((t) => ({ ...slide(4)(t), pointing: t < 900 }), 1500).ends).toHaveLength(1);
    expect(run((t) => (t < 900 ? slide(4)(t) : null), 1500).ends).toHaveLength(1);
  });

  it('nothing else starts it: an open hand, a predicted or pinching hand, sliding too far away, too slowly, across, or to and fro', () => {
    const none = (path: (t: number) => PluckHand | null) => expect(run(path, 1500).moves).toHaveLength(0);
    none((t) => ({ ...slide(4)(t), pointing: false }));
    none((t) => ({ ...slide(4)(t), predicted: true }));
    none((t) => ({ ...slide(4)(t), blocked: true }));
    none(slide(4, 0.3));
    none(slide(1.5));
    none((t) => tip(0, -0.3 + (0.6 * t) / 1500));
    none((t) => tip(0.03 * Math.sin(t / 60), 0.005));
    // A string that cannot be played yet.
    expect(run(slide(4), 1500, [{ ...STRING, pluckable: false }]).moves).toHaveLength(0);
  });

  it('a real flick on the way starts the slide over, and a flick while bowing sounds and lifts the bow', () => {
    const b = new BowDetector();
    for (let t = 0; t <= 200; t += 33) b.update([slide(4)(t)], [STRING], t);
    expect(b.plucks({ handId: 7, stringId: 1, speed: 6 })).toBe(true);
    for (let t = 231; t < 600; t += 33) expect(b.update([slide(4)(t)], [STRING], t)).toEqual([]);
    for (let t = 627; t < 900; t += 33) b.update([slide(4)(t)], [STRING], t);
    expect(b.bowing(7, 1)).toBe(true);
    expect(b.plucks({ handId: 7, stringId: 1, speed: 0.8 })).toBe(false);
    expect(b.plucks({ handId: 7, stringId: 1, speed: 6 })).toBe(true);
    expect(b.update([slide(4)(910)], [STRING], 910)).toContainEqual({ type: 'end', stringId: 1, handId: 7 });
  });
});

describe('bowing through the play engine', () => {
  /** A real pointing hand from a recording. */
  function pointingHand(): HandFrame {
    const rec = loadFixture('pinch-test/laptop');
    const size = { width: rec.source.width, height: rec.source.height };
    const p = new PlayPipeline(() => size);
    let run = 0;
    for (const f of rec.frames) {
      const out = p.frame({ t: f.t, hands: f.hands, poses: null, size, mirrored: true, screen: null });
      run = f.hands.length === 1 && out.hands[0]?.pinch.pointing ? run + 1 : 0;
      if (run < 3) continue;
      // Seen from the side, not pointing at the camera.
      const h = f.hands[0]!;
      const [tip, wrist] = [toSpace(h.landmarks[LM.INDEX_TIP]!, size), toSpace(h.landmarks[LM.WRIST]!, size)];
      if (Math.hypot(tip.x - wrist.x, tip.y - wrist.y) > 1.5 * palmLength(h, size)) return h;
    }
    throw new Error('no pointing hand in the recording');
  }

  it.each([['middle', true], ['index', false]] as const)('a string made with %s fingers: bowed = %s, and never plucked by the slide', (finger, bowed) => {
    const size = { width: SOURCE_640.width, height: SOURCE_640.height };
    const p = new PlayPipeline(() => size);
    const frame = (t: number, hands: HandFrame[]) => p.frame({ t, hands, poses: null, size, mirrored: true, screen: null });
    const start = stringScenario([finger, finger]).filter((x) => x.t < 1200);
    for (const f of start) frame(f.t, f.hands);
    // The hands stay open past the re-grab time, so the string pins.
    for (let t = 1200; t < 2100; t += 33) frame(t, start[start.length - 1]!.hands);
    const s = p.engine.board.strings[0]!;
    expect(s.state).toBe('pinned');
    // Half size (further back), so the string is a few palms long.
    const real = pointingHand();
    const wrist = real.landmarks[LM.WRIST]!;
    const point = placed(real, wrist.x, wrist.y, 0.5);
    const at = point.landmarks[LM.INDEX_TIP]!;
    // String ends back in image coordinates (camera space: height-normalised, centred).
    const img = (q: { x: number; y: number }) => {
      const o = toSpace({ x: 0, y: 0 }, size);
      const e = toSpace({ x: 1, y: 1 }, size);
      return { x: (q.x - o.x) / (e.x - o.x), y: (q.y - o.y) / (e.y - o.y) };
    };
    const [a, b] = [img(s.a), img(s.b)];
    let moves = 0;
    let plucks = 0;
    for (let t = 2700; t < 5300; t += 33) {
      // Rest above the string's start, then slide along it.
      const k = Math.max(0, (t - 3900) / 1300) * 0.9 + 0.05;
      const y = t < 3900 ? 0.012 : 0.006;
      const out = frame(t, [moved(point, a.x + (b.x - a.x) * k - at.x, a.y + (b.y - a.y) * k - y - at.y)]);
      moves += out.bows.filter((e) => e.type === 'move').length;
      plucks += out.plucks.length;
    }
    expect(moves > 0).toBe(bowed);
    expect(plucks).toBe(0);
  });
});

describe('no accidental bows in the recorded sessions (Guided play is not used)', () => {
  const names = ['recordings', 'pinch-test', 'quality', 'angles'].flatMap((d) => fixtureNames(d).map((n) => `${d}/${n}`));

  /** Frames with a pointing hand, those with its fingertip within a palm's third of a laid string, and strings made. */
  const seen = { pointing: 0, near: 0, strings: 0 };

  it.each(names)('%s: none on the strings made there (played as violins), nor on strings laid across the picture', (name) => {
    const rec = loadFixture(name);
    let size = { width: rec.source.width, height: rec.source.height };
    const p = new PlayPipeline(() => size);
    const real = new BowDetector();
    // Level and upright strings through the picture, each with its own detector.
    const laid: PluckString[] = [-0.3, -0.15, 0, 0.15, 0.3].flatMap((k, i) => [
      { id: 100 + i, a: { x: -0.6, y: k }, b: { x: 0.6, y: k }, pluckable: true },
      { id: 200 + i, a: { x: k, y: -0.4 }, b: { x: k, y: 0.4 }, pluckable: true },
    ]);
    const detectors = laid.map(() => new BowDetector());
    let bows = 0;
    let pointing = 0;
    let near = 0;
    const madeIds = new Set<number>();
    const across: string[] = [];
    for (const f of rec.frames) {
      if (f.size) size = { ...f.size };
      const out = p.frame({ t: f.t, hands: f.hands, poses: f.poses ?? null, size, mirrored: rec.source.mirrored, screen: null });
      const hands: PluckHand[] = out.hands.map((v) => {
        const h = p.tracked.find((x) => x.id === v.id)!;
        return {
          id: v.id,
          points: [...FINGERTIPS.map((i) => toSpace(h.hand.landmarks[i]!, size)), toSpace(palmCentre(h.hand), size)],
          palm: palmLength(h.hand, size),
          blocked: v.pinch.finger !== null,
          pointing: v.pinch.pointing,
          predicted: h.status !== 'tracked',
        };
      });
      const made = p.engine.board.strings.map((s) => ({ id: s.id, a: s.a, b: s.b, pluckable: p.engine.board.pluckable(s, f.t) }));
      for (const s of made) madeIds.add(s.id);
      for (const h of hands) {
        if (!h.pointing) continue;
        pointing++;
        const q = h.points[INDEX_POINT]!;
        if (laid.some((s) => (s.id < 200 ? Math.abs(q.y - s.a.y) : Math.abs(q.x - s.a.x)) < h.palm / 3)) near++;
      }
      bows += real.update(hands, made, f.t).length;
      detectors.forEach((d, i) => {
        if (d.update(hands, [laid[i]!], f.t).length) across.push(`${laid[i]!.id}@${Math.round(f.t)}`);
      });
    }
    expect(bows).toBe(0);
    expect(across).toEqual([]);
    seen.pointing += pointing;
    seen.near += near;
    seen.strings += madeIds.size;
  }, 60_000);

  it('had plenty of chances to go wrong: pointing hands, near strings', () => {
    expect(seen.pointing).toBeGreaterThan(300);
    expect(seen.near).toBeGreaterThan(100);
    expect(seen.strings).toBeGreaterThan(5);
  });
});
