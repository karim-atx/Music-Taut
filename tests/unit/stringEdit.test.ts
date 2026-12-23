/** Editing a pinned string: moving, re-tuning, deleting and muting it (model/strings.ts), and the touch gestures that do it (gestures/touch.ts). */
import { describe, expect, it } from 'vitest';
import { compareDecisions, replayDecisions } from '../../src/dev/decisionLog';
import { GESTURES } from '../../src/gestures/config';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { TouchGestures, hitString, type TouchPoint, type TouchString } from '../../src/gestures/touch';
import { PitchTracker } from '../../src/model/pitch';
import { MIN_EDIT_PALMS } from '../../src/model/strings';
import { dist } from '../../src/tracking/space';
import { placeMenu } from '../../src/ui/menuPlacement';
import { simulateLive } from '../helpers/liveSim';
import { recording, stringScenario } from '../helpers/synthetic';

const SIZE = { width: 640, height: 480 };
/** A pipeline with one pinned guitar string (id 1). */
function withString(): PlayPipeline {
  const p = new PlayPipeline(() => SIZE);
  p.act({ type: 'picker', instrument: 'guitar' }, 0);
  for (const f of stringScenario()) if (f.t < 1390) p.frame({ t: f.t, hands: f.hands, poses: null, size: SIZE, mirrored: true, screen: null });
  expect(p.engine.board.strings[0]?.state).toBe('pinned');
  return p;
}
const str = (p: PlayPipeline) => p.engine.board.strings[0]!;

describe('moving and re-tuning a pinned string', () => {
  it('moving it keeps its length and note', () => {
    const p = withString();
    const before = structuredClone(str(p));
    p.act({ type: 'grab', stringId: 1, part: 'whole', at: { x: 0, y: 0 } }, 2000);
    expect(p.act({ type: 'drag', at: { x: 0.1, y: -0.2 } }, 2010).strings).toEqual([]);
    expect(str(p).a.x).toBeCloseTo(before.a.x + 0.1);
    expect(str(p).b.y).toBeCloseTo(before.b.y - 0.2);
    expect(str(p).note).toBe(before.note);
    expect(p.act({ type: 'drop' }, 2020).strings).toEqual([expect.objectContaining({ type: 'edited', what: 'move' })]);
    // Just put down, it ignores plucks for a moment.
    expect(p.engine.board.pluckable(str(p), 2020)).toBe(false);
    expect(p.engine.board.pluckable(str(p), 2020 + GESTURES.string.settleMs)).toBe(true);
  });

  it('dragging an end changes the note by the rule for making a string, with its hysteresis', () => {
    const p = withString();
    const s = str(p);
    const b0 = { ...s.b };
    const expected = new PitchTracker('guitar').resume(s.note);
    p.act({ type: 'grab', stringId: 1, part: 'b', at: b0 }, 2000);
    const events: number[] = [];
    for (let i = 1; i <= 60; i++) {
      const at = { x: b0.x + i * 0.01, y: b0.y };
      for (const e of p.act({ type: 'drag', at }, 2000 + i).strings) if (e.type === 'note') events.push(e.string.note);
      expect(s.note).toBe(expected.update(dist(s.a, at) / s.palm));
    }
    expect(events.length).toBeGreaterThan(2);
    // Longer is lower, one note at a time.
    expect([...events].sort((x, y) => y - x)).toEqual(events);
    // Trembling at a boundary doesn't flicker: a small step back keeps the note.
    const note = s.note;
    p.act({ type: 'drag', at: { x: s.b.x - 0.02 * s.palm, y: s.b.y } }, 2100);
    expect(s.note).toBe(note);
    expect(p.act({ type: 'drop' }, 2200).strings).toEqual([expect.objectContaining({ type: 'edited', what: 'retune' })]);
  });

  it('an end never comes closer than the shortest length, and a grab without a move changes nothing', () => {
    const p = withString();
    const s = str(p);
    const before = structuredClone(s);
    p.act({ type: 'grab', stringId: 1, part: 'a', at: s.a }, 2000);
    expect(p.act({ type: 'drop' }, 2001).strings).toEqual([]);
    expect(s).toEqual(before);
    p.act({ type: 'grab', stringId: 1, part: 'a', at: s.a }, 2002);
    p.act({ type: 'drag', at: { ...s.b } }, 2003);
    expect(dist(s.a, s.b)).toBeCloseTo(MIN_EDIT_PALMS * s.palm);
  });

  it('letting go off the edge, or Delete, removes it with the fade; mute leaves it', () => {
    const p = withString();
    expect(p.act({ type: 'mute', stringId: 1 }, 1900).strings).toEqual([expect.objectContaining({ type: 'muted' })]);
    expect(str(p).state).toBe('pinned');
    p.act({ type: 'grab', stringId: 1, part: 'whole', at: { x: 0, y: 0 } }, 2000);
    p.act({ type: 'drag', at: { x: 2, y: 0 } }, 2010);
    expect(p.act({ type: 'drop', remove: true }, 2020).strings).toEqual([{ type: 'removed', id: 1, reason: 'delete' }]);
    expect(str(p).state).toBe('removing');
    const q = withString();
    expect(q.act({ type: 'delete', stringId: 1 }, 2000).strings).toEqual([{ type: 'removed', id: 1, reason: 'delete' }]);
    expect(q.act({ type: 'delete', stringId: 1 }, 2001).strings).toEqual([]);
    expect(q.act({ type: 'mute', stringId: 1 }, 2002).strings).toEqual([]);
  });

  it('a logged session with edits replays to the same decisions', () => {
    const at = (afterFrame: number, action: Parameters<PlayPipeline['act']>[0]) => ({ afterFrame, action });
    const rec = simulateLive(recording(stringScenario()), {
      actions: [at(37, { type: 'grab', stringId: 1, part: 'b', at: { x: 0, y: 0 } }), at(38, { type: 'drag', at: { x: 0.3, y: 0 } }), at(39, { type: 'drop' }), at(40, { type: 'mute', stringId: 1 }), at(60, { type: 'delete', stringId: 1 })],
    });
    expect(compareDecisions(rec, replayDecisions(rec))).toEqual([]);
  });
});

describe('touch and mouse on a string', () => {
  const S: TouchString[] = [
    { id: 1, a: { x: 100, y: 200 }, b: { x: 300, y: 200 }, tag: { x0: 180, y0: 214, x1: 220, y1: 234 } },
    { id: 2, a: { x: 100, y: 260 }, b: { x: 300, y: 260 } },
  ];
  const at = (x: number, y: number, t = 0, mouse = false): TouchPoint => ({ id: 1, x, y, t, mouse });
  const make = () => new TouchGestures(() => ({ x0: 0, y0: 100, x1: 390, y1: 600 }));

  it('a tap on a string, near it, or on its tag selects it; a tap elsewhere selects nothing', () => {
    for (const [x, y, id] of [[200, 200, 1], [150, 218, 1], [200, 224, 1], [200, 250, 2], [200, 400, null]] as const) {
      const g = make();
      g.down(at(x, y), S);
      expect(g.up(at(x + 2, y + 2, 50))).toEqual([expect.objectContaining({ type: 'tap', stringId: id })]);
    }
  });

  it('knows the ends from the middle, and leaves a short string a middle', () => {
    expect(hitString({ x: 110, y: 205 }, S, 24)?.part).toBe('a');
    expect(hitString({ x: 296, y: 195 }, S, 24)?.part).toBe('b');
    expect(hitString({ x: 200, y: 205 }, S, 24)?.part).toBe('whole');
    const short: TouchString[] = [{ id: 3, a: { x: 0, y: 0 }, b: { x: 40, y: 0 } }];
    expect(hitString({ x: 20, y: 0 }, short, 24)?.part).toBe('whole');
  });

  it('dragging the middle moves it, stays in the picture until the finger leaves it, and deletes past the edge', () => {
    const g = make();
    g.down(at(200, 200), S);
    expect(g.move(at(203, 203))).toEqual([]);
    expect(g.move(at(200, 240))).toEqual([{ type: 'grab', stringId: 1, part: 'whole', at: { x: 200, y: 200 } }, { type: 'drag', part: 'whole', off: false, at: { x: 200, y: 240 } }]);
    // Its left end is 100 px left of the finger: it stops at the edge.
    expect(g.move(at(60, 240))).toEqual([{ type: 'drag', part: 'whole', off: false, at: { x: 108, y: 240 } }]);
    expect(g.move(at(4, 240))).toEqual([expect.objectContaining({ off: true })]);
    expect(g.up(at(4, 240))).toEqual([{ type: 'drop', remove: true }]);
    // The room above the picture counts as off it too.
    const h = make();
    h.down(at(200, 200), S);
    h.move(at(200, 50));
    expect(h.up(at(200, 50))).toEqual([{ type: 'drop', remove: true }]);
  });

  it('dragging an end keeps it in the picture and never deletes; a cancelled drag stays put', () => {
    const g = make();
    g.down(at(298, 200), S);
    expect(g.move(at(500, 200)).at(-1)).toEqual({ type: 'drag', part: 'b', off: false, at: { x: 382, y: 200 } });
    expect(g.up(at(500, 200))).toEqual([{ type: 'drop', remove: false }]);
    const h = make();
    h.down(at(200, 200), S);
    h.move(at(200, 300));
    expect(h.cancel(1)).toEqual([{ type: 'drop', remove: false }]);
    expect(h.dragging).toBe(false);
  });
});

describe('where the menu goes', () => {
  const screen = { x0: 10, y0: 10, x1: 380, y1: 834 };
  const size = { w: 320, h: 66 };
  it('never covers the string, wherever it is, and keeps off the controls', () => {
    const hud = { x0: 60, y0: 750, x1: 330, y1: 834 };
    for (const [a, b] of [
      [{ x: 40, y: 200 }, { x: 350, y: 210 }],
      [{ x: 195, y: 170 }, { x: 195, y: 680 }],
      [{ x: 20, y: 170 }, { x: 370, y: 680 }],
      [{ x: 20, y: 20 }, { x: 60, y: 30 }],
      [{ x: 100, y: 740 }, { x: 300, y: 740 }],
    ] as const) {
      const p = placeMenu(a, b, size, screen, [hud]);
      const box = { x0: p.x, y0: p.y, x1: p.x + size.w, y1: p.y + size.h };
      expect(box.x0).toBeGreaterThanOrEqual(10);
      expect(box.x1).toBeLessThanOrEqual(380);
      expect(box.y1).toBeLessThanOrEqual(834);
      for (let k = 0; k <= 1; k += 0.02) {
        const q = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
        expect(q.x > box.x0 && q.x < box.x1 && q.y > box.y0 && q.y < box.y1, JSON.stringify({ a, b, p })).toBe(false);
      }
      expect(box.x0 < hud.x1 && hud.x0 < box.x1 && box.y0 < hud.y1 && hud.y0 < box.y1).toBe(false);
    }
  });

  it('is near the string', () => {
    const p = placeMenu({ x: 60, y: 400 }, { x: 330, y: 400 }, size, screen, []);
    expect(Math.abs(p.y + size.h / 2 - 400)).toBeLessThan(80);
  });
});
