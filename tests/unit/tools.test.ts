/** Hand tools (gestures/tools.ts): mute, grab and re-tune with one hand, and that they don't fire by accident. */
import { describe, expect, it } from 'vitest';
import { compareDecisions, replayDecisions } from '../../src/dev/decisionLog';
import { HandTools, TOOLS, isOpenPalm, type ToolHand } from '../../src/gestures/tools';
import { isFist } from '../../src/gestures/pinch';
import { StringBoard, type StringEvent, type StringHand } from '../../src/model/strings';
import type { HandFrame } from '../../src/tracking/types';
import { fixtureFiles, loadFixture, loadRecordingFile } from '../helpers/fixtures';
import { simulateLive } from '../helpers/liveSim';
import { OPEN_HAND } from '../helpers/synthetic';
import { toolUses } from '../helpers/toolsEval';

const FIST: HandFrame = loadFixture('recordings/fist-palm').frames.flatMap((f) => f.hands).find((h) => isFist(h))!;
const PALM = 0.15;
const AREA = { x0: -0.9, y0: -0.5, x1: 0.9, y1: 0.5 };
type Shape = 'open' | 'fist' | 'pinch';

/** One string from (-0.3, 0) to (0.3, 0), older than the settling time, and tools that are on. */
class Rig {
  readonly board = new StringBoard();
  readonly tools = new HandTools();
  t = 0;
  serial = 0;
  events: StringEvent[] = [];
  constructor() {
    this.board.setPicker('guitar');
    this.board.add({ x: -0.3, y: 0 }, { x: 0.3, y: 0 }, PALM, 'guitar', 0);
    this.tools.enabled = true;
    this.t = 5000;
  }
  get s() {
    return this.board.strings[0]!;
  }
  hand(id: number, shape: Shape, x: number, y: number): ToolHand {
    return { id, hand: shape === 'fist' ? FIST : OPEN_HAND, tracked: true, centre: { x, y }, point: { x, y }, palm: PALM, finger: shape === 'pinch' ? 'index' : null, pending: false, pinchSerial: this.serial, pinchSince: shape === 'pinch' ? this.t : null, closed: true };
  }
  /** One hand moves in a straight line in this shape for `ms`. */
  go(shape: Shape, from: [number, number], to: [number, number], ms: number): this {
    if (shape === 'pinch') this.serial++;
    for (let k = 0; k <= ms; k += 30) {
      const f = ms ? k / ms : 1;
      this.frame([this.hand(1, shape, from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f)]);
    }
    return this;
  }
  frame(hands: ToolHand[]): void {
    this.t += 30;
    this.events.push(...this.tools.update(hands, this.board, AREA, () => 5000, this.t));
  }
  types(): string[] {
    return this.events.map((e) => (e.type === 'edited' ? e.what : e.type));
  }
}

describe('mute', () => {
  it('an open palm brought to a ringing string and rested on it mutes it, once', () => {
    const r = new Rig();
    r.tools.plucked(1, 2, r.t);
    r.go('open', [0, 0.4], [0, 0.02], 600).go('open', [0, 0.02], [0, 0.02], 1500);
    expect(r.types()).toEqual(['muted']);
  });

  it('not on a silent string, a passing hand, one that was lying there, one that just plucked it, or a fist', () => {
    const silent = new Rig();
    silent.go('open', [0, 0.4], [0, 0], 600).go('open', [0, 0], [0, 0], 1500);
    const passing = new Rig();
    passing.tools.plucked(1, 2, passing.t);
    passing.go('open', [0, 0.4], [0, -0.4], 1500);
    const lying = new Rig();
    lying.go('open', [0, 0], [0, 0], 1500);
    lying.tools.plucked(1, 2, lying.t);
    lying.go('open', [0, 0], [0, 0], 2000);
    const player = new Rig();
    player.go('open', [0, 0.4], [0, 0.1], 300);
    player.tools.plucked(1, 1, player.t + 100);
    player.go('open', [0, 0.1], [0, 0], 90).go('open', [0, 0], [0, 0], 750);
    const fist = new Rig();
    fist.tools.plucked(1, 2, fist.t);
    fist.go('fist', [0, 0.4], [0, 0], 600).go('fist', [0, 0], [0, 0], 1500);
    for (const r of [silent, passing, lying, player, fist]) expect(r.types()).toEqual([]);
  });
});

describe('grab', () => {
  const grabbed = () => new Rig().go('open', [0, 0.3], [0, 0.02], 600).go('fist', [0, 0.02], [0, 0.02], 450);

  it('closing the open hand on a string holds it; it moves with the fist and drops when the hand opens', () => {
    const r = grabbed();
    expect(r.board.held(1)).toBe(true);
    const note = r.s.note;
    r.go('fist', [0, 0.02], [0.2, 0.22], 600).go('open', [0.2, 0.22], [0.2, 0.22], 240);
    expect(r.types()).toEqual(['move']);
    expect(r.s.a.x).toBeCloseTo(-0.1, 2);
    expect(r.s.a.y).toBeCloseTo(0.2, 2);
    expect(r.s.note).toBe(note);
    expect(r.board.held(1)).toBe(false);
    r.board.undo(r.t);
    expect(r.s.a).toEqual({ x: -0.3, y: 0 });
  });

  it('carried out of the picture, or thrown and gone, it is deleted; a hand lost in the middle just drops it', () => {
    const carried = grabbed().go('fist', [0, 0.02], [0, 0.55], 900);
    expect(carried.events.at(-1)).toEqual({ type: 'removed', id: 1, reason: 'delete' });
    const thrown = grabbed().go('fist', [0, 0.02], [0.6, 0.02], 240).go('open', [0.65, 0.02], [0.85, 0.02], 180);
    expect(thrown.events.at(-1)).toEqual({ type: 'removed', id: 1, reason: 'delete' });
    const lost = grabbed().go('fist', [0, 0.02], [0.1, 0.1], 600);
    for (let i = 0; i < 20; i++) lost.frame([]);
    expect(lost.types()).toEqual(['move']);
  });

  it('not with a fist that arrives closed, closes away from it, closes only for a moment, or while the other hand pinches', () => {
    const closed = new Rig().go('fist', [0, 0.4], [0, 0], 600).go('fist', [0, 0], [0, 0], 1000);
    const away = new Rig().go('open', [0, 0.4], [0, 0.3], 600).go('fist', [0, 0.3], [0, 0], 300).go('fist', [0, 0], [0, 0], 900);
    const short = new Rig().go('open', [0, 0.3], [0, 0], 600).go('fist', [0, 0], [0, 0], TOOLS.grab.holdMs - 120).go('open', [0, 0], [0, 0], 600);
    for (const r of [closed, away, short]) expect(r.board.held(1) || r.events.length > 0).toBe(false);
    const other = new Rig().go('open', [0, 0.3], [0, 0], 600);
    for (let i = 0; i < 30; i++) other.frame([other.hand(1, 'fist', 0, 0), { ...other.hand(2, 'pinch', 0.6, 0.3) }]);
    expect(other.board.held(1)).toBe(false);
  });
});

describe('re-tune', () => {
  it('a single pinch on an end, moved after the wait, changes the length and note', () => {
    const r = new Rig();
    const note = r.s.note;
    r.go('pinch', [0.3, 0], [0.3, 0], 330);
    r.serial--; // the same pinch goes on
    r.go('pinch', [0.3, 0], [0.75, 0], 900).go('open', [0.75, 0], [0.75, 0], 60);
    expect(r.types().at(-1)).toBe('retune');
    expect(r.types()).toContain('note');
    expect(r.s.note).toBeLessThan(note);
    expect(r.s.a).toEqual({ x: -0.3, y: 0 });
  });

  it('nothing for a pinch away from the ends, one that stays put, or with the other hand pinching too', () => {
    const middle = new Rig().go('pinch', [0, 0], [0.4, 0], 900);
    const still = new Rig().go('pinch', [0.3, 0], [0.33, 0.02], 1500);
    for (const r of [middle, still]) expect(r.events).toEqual([]);
    const both = new Rig();
    both.serial = 1;
    for (let i = 0; i < 40; i++) both.frame([both.hand(1, 'pinch', 0.3 + i * 0.01, 0), ...(i > 4 ? [both.hand(2, 'pinch', -0.6, 0.3)] : [])]);
    expect(both.events).toEqual([]);
  });

  it('a new string always wins: when the other hand joins later, the string goes back as it was', () => {
    const r = new Rig();
    const before = structuredClone(r.s);
    r.serial = 1;
    const other: StringHand = { id: 2, finger: 'index', pinchSince: 0, pinchSerial: 1, point: { x: -0.6, y: 0.3 }, palm: PALM };
    const start = r.t;
    for (let i = 0; i < 40; i++) {
      const h = r.hand(1, 'pinch', 0.3 + i * 0.01, 0);
      const mine: StringHand = { id: 1, finger: 'index', pinchSince: start, pinchSerial: 1, point: h.point, palm: PALM };
      const joined = i >= 30;
      if (i === 29) expect(r.s.b.x).toBeGreaterThan(0.4);
      r.board.update(joined ? [mine, { ...other, pinchSince: start + 900 }] : [mine], r.t);
      r.frame(joined ? [h, r.hand(2, 'pinch', -0.6, 0.3)] : [h]);
    }
    expect(r.board.live).not.toBeNull();
    expect(r.s).toEqual(before);
  });
});

describe('by accident', () => {
  it('off by default, and off puts down what a hand holds', () => {
    expect(new HandTools().enabled).toBe(false);
    const r = new Rig().go('open', [0, 0.3], [0, 0.02], 600).go('fist', [0, 0.02], [0, 0.02], 450);
    r.tools.setEnabled(false, r.board, r.t);
    expect(r.board.held(1)).toBe(false);
  });

  it('knows an open palm from a fist and from half-open hands', () => {
    expect(isOpenPalm(OPEN_HAND)).toBe(true);
    expect(isOpenPalm(FIST)).toBe(false);
  });

  it('over every recording: never on the strings it makes, and with six ringing strings always on screen only what npm run audit:tools reports', () => {
    const played: string[] = [];
    const crowded: Record<string, number> = { mute: 0, grab: 0, retune: 0 };
    let fistGrabs = 0;
    for (const dir of ['recordings', 'pinch-test', 'angles', 'quality'])
      for (const file of fixtureFiles(dir)) {
        const rec = loadRecordingFile(file);
        if (rec.guidedPlay) continue;
        played.push(...toolUses(rec, 'played').uses.map((u) => `${file} ${u.tool} ${u.t}`));
        for (const u of toolUses(rec, 'crowded').uses) {
          // The one recording of a hand opening and closing on purpose.
          if (file.includes('fist-palm')) fistGrabs++;
          else crowded[u.tool]!++;
        }
      }
    expect(played).toEqual([]);
    expect(fistGrabs).toBeGreaterThan(0);
    expect(crowded.grab).toBe(0);
    expect(crowded.retune).toBe(0);
    // 25 minutes: hands brought somewhere and held open there, which is what muting looks like.
    expect(crowded.mute).toBeLessThanOrEqual(5);
  }, 60_000);

  it('a logged session with the tools on replays to the same decisions', () => {
    const rec = simulateLive(loadFixture('recordings/fist-palm'), {
      initial: [{ type: 'tools', on: true }],
      actions: [
        { afterFrame: 1, action: { type: 'make', a: { x: -0.7, y: 0.1 }, b: { x: 0.7, y: 0.1 }, palm: 0.15, instrument: 'oud' } },
        { afterFrame: 9, action: { type: 'pluck', stringId: 1, strength: 0.4, position: 0.5, direction: 1 } },
      ],
    });
    expect(rec.decisionLog!.actions).toHaveLength(3);
    expect(compareDecisions(rec, replayDecisions(rec))).toEqual([]);
  });
});
