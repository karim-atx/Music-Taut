import { describe, expect, it } from 'vitest';
import { MainPlayer, People, assign, personAt, type HandObs, type PoseObs } from '../../src/model/players';
import { PlayEngine } from '../../src/gestures/engine';
import { HandPersistence } from '../../src/tracking/coasting';
import { OPEN_HAND, SOURCE_640, moved, otherHand, pinching, placed } from '../helpers/synthetic';
import type { HandFrame } from '../../src/tracking/types';

const obs = (id: number, x: number, _side: 'Left' | 'Right', y = 0.1): HandObs => ({
  id,
  wrist: { x, y },
  palm: 0.08,
  box: { x0: x - 0.08, y0: y - 0.2, x1: x + 0.08, y1: y },
});

const pose = (cx: number, lx: number, rx: number): PoseObs => ({
  wrists: [{ x: lx, y: 0.1 }, { x: rx, y: 0.1 }],
  centre: { x: cx, y: -0.2 },
  box: { x0: cx - 0.3, y0: -0.5, x1: cx + 0.3, y1: 0.5 },
});

describe('grouping hands into people', () => {
  it('assign finds the cheapest pairing under a limit', () => {
    expect(assign([[1, 5], [2, 1]], 10)).toEqual([[0, 0], [1, 1]]);
    expect(assign([[1, 20]], 10)).toEqual([[0, 0]]);
    expect(assign([[20]], 10)).toEqual([]);
  });

  it('one or two hands are one person (no pose needed)', () => {
    const p = new People();
    const list = p.update([obs(1, -0.2, 'Left'), obs(2, 0.2, 'Right')], null, 0);
    expect(list).toHaveLength(1);
    expect(list[0]!.handIds.sort()).toEqual([1, 2]);
  });

  it('with poses, each hand goes to the person whose wrist is nearest', () => {
    const p = new People();
    const hands = [obs(1, -0.75, 'Left'), obs(2, -0.45, 'Right'), obs(3, 0.45, 'Left'), obs(4, 0.75, 'Right')];
    const list = p.update(hands, [pose(-0.6, -0.75, -0.45), pose(0.6, 0.45, 0.75)], 0);
    expect(list).toHaveLength(2);
    expect(list.map((x) => [...x.handIds].sort()).sort()).toEqual([[1, 2], [3, 4]]);
  });

  it('two people standing close keep their identities as they move', () => {
    const p = new People();
    const at = (dx: number) => [obs(1, -0.3 + dx, 'Left'), obs(2, -0.1 + dx, 'Right'), obs(3, 0.1 - dx, 'Left'), obs(4, 0.3 - dx, 'Right')];
    const first = p.update(at(0), [pose(-0.2, -0.3, -0.1), pose(0.2, 0.1, 0.3)], 0);
    const idOf = (list: typeof first, hand: number) => list.find((x) => x.handIds.includes(hand))!.id;
    const a = idOf(first, 1);
    const b = idOf(first, 3);
    // They drift towards each other; poses only every 200 ms.
    let list = first;
    for (let t = 33, k = 0; t < 2000; t += 33, k++) {
      const dx = Math.min(0.08, t / 20000);
      list = p.update(at(dx), k % 6 === 0 ? [pose(-0.2 + dx, -0.3 + dx, -0.1 + dx), pose(0.2 - dx, 0.1 - dx, 0.3 - dx)] : null, t);
    }
    expect(idOf(list, 1)).toBe(a);
    expect(idOf(list, 2)).toBe(a);
    expect(idOf(list, 3)).toBe(b);
    expect(idOf(list, 4)).toBe(b);
  });

  it('without a confirmed second body, all hands are one person (even 3 or 4 of them, far apart)', () => {
    const p = new People();
    const list = p.update([obs(1, -0.75, 'Left'), obs(2, -0.5, 'Left'), obs(3, 0.5, 'Left'), obs(4, 0.75, 'Left')], null, 0);
    expect(list).toHaveLength(1);
    // A pose result with one body keeps it that way.
    expect(p.update([obs(1, -0.75, 'Left'), obs(2, 0.75, 'Left'), obs(3, 0.5, 'Left')], [pose(0, -0.75, 0.75)], 33)).toHaveLength(1);
  });

  it('once 2 bodies are confirmed, new hands between pose results pair up by position, closest first', () => {
    const p = new People();
    p.update([], [pose(-0.6, -0.75, -0.5), pose(0.6, 0.5, 0.75)], 0);
    const list = p.update([obs(1, -0.75, 'Left'), obs(2, -0.5, 'Left'), obs(3, 0.5, 'Left'), obs(4, 0.75, 'Left')], null, 100);
    expect(list.filter((x) => x.handIds.length).map((x) => [...x.handIds].sort()).sort()).toEqual([[1, 2], [3, 4]]);
    // Without another 2-body pose result, it goes back to one person.
    expect(p.update([obs(1, -0.75, 'Left'), obs(4, 0.75, 'Left')], null, 3000)).toHaveLength(1);
  });

  it('one person: hands wide apart, crossing, leaving and coming back never trigger the switch question', () => {
    const people = new People();
    const m = new MainPlayer();
    const events: string[] = [];
    let nextHand = 1;
    let ids = [nextHand++, nextHand++];
    const personIds = new Set<number>();
    const step = (hands: HandObs[], poses: PoseObs[] | null, pinched: boolean, t: number) => {
      const list = people.update(hands, poses, t, m.id);
      for (const x of list) if (x.handIds.length) personIds.add(x.id);
      const who = pinched && hands.length ? [people.personOf(hands[0]!.id)!] : [];
      // 3 strings stay on screen the whole time.
      for (const e of m.update(list, who, 3, t)) events.push(e.type === 'confirm' ? `confirm:${e.reason}` : e.type);
    };
    let t = 0;
    // Hands at the far edges of the frame (much more than arm's reach apart in palm lengths); pinch to become main.
    for (; t < 1000; t += 33) step([obs(ids[0]!, -0.95, 'Left'), obs(ids[1]!, 0.95, 'Right')], t % 330 === 0 ? [pose(0, -0.95, 0.95)] : null, t === 99, t);
    // Hands cross over: the left one goes right and back.
    for (; t < 3000; t += 33) {
      const k = Math.sin(((t - 1000) / 2000) * Math.PI);
      step([obs(ids[0]!, -0.9 + 1.8 * k, 'Left'), obs(ids[1]!, 0.9 - 1.8 * k, 'Right')], null, false, t);
    }
    // Both hands leave the frame for 5 s (the main player is released).
    for (; t < 8000; t += 33) step([], null, false, t);
    // They come back as new tracks, one at a time, far apart, and pinch.
    ids = [nextHand++, nextHand++];
    for (; t < 8300; t += 33) step([obs(ids[0]!, 0.9, 'Left')], null, false, t);
    for (; t < 9500; t += 33) step([obs(ids[0]!, 0.9, 'Left'), obs(ids[1]!, -0.9, 'Right')], null, t === 8796, t);
    // A third, ghost hand flickers in (no second body seen).
    for (; t < 10000; t += 33) step([obs(ids[0]!, 0.9, 'Left'), obs(ids[1]!, -0.9, 'Right'), obs(99, 0, 'Left', 0.5)], t % 198 === 0 ? [pose(0, -0.9, 0.9)] : null, t === 9603, t);
    expect(events.filter((e) => e.startsWith('confirm'))).toEqual([]);
    expect(personIds.size).toBe(1);
    expect(events).toEqual(['main', 'released', 'main']);
    expect(m.confirming).toBeNull();
  });

  it('a tap picks the person under it', () => {
    const p = new People();
    const list = p.update([obs(1, -0.75, 'Left'), obs(2, -0.45, 'Right'), obs(3, 0.45, 'Left'), obs(4, 0.75, 'Right')], [pose(-0.6, -0.75, -0.45), pose(0.6, 0.45, 0.75)], 0);
    const right = list.find((x) => x.handIds.includes(3))!.id;
    expect(personAt(list, { x: 0.6, y: 0 })).toBe(right);
    expect(personAt(list, { x: 3, y: 3 })).toBeNull();
  });
});

describe('main player', () => {
  const persons = (ids: number[]) => ids.map((id) => ({ id, handIds: [id * 10], centre: { x: id, y: 0 }, box: { x0: 0, y0: 0, x1: 0, y1: 0 }, lastSeen: 0 }));

  it('the first person to pinch becomes main', () => {
    const m = new MainPlayer();
    expect(m.update(persons([1, 2]), [], 0, 0)).toEqual([]);
    expect(m.update(persons([1, 2]), [2], 0, 33)).toEqual([{ type: 'main', personId: 2 }]);
    expect(m.update(persons([1, 2]), [1], 0, 66)).toEqual([]);
    expect(m.id).toBe(2);
  });

  it('switching with no strings resets at once; with strings it asks first', () => {
    const m = new MainPlayer();
    m.update(persons([1, 2]), [1], 0, 0);
    expect(m.requestSwitch(2, 0, 10)).toEqual([{ type: 'main', personId: 2 }, { type: 'reset', personId: 2 }]);
    expect(m.requestSwitch(1, 3, 20)).toEqual([{ type: 'confirm', personId: 1, reason: 'switch' }]);
    expect(m.confirming).toEqual({ personId: 1, reason: 'switch' });
    // Cancel: nothing changes.
    expect(m.confirm(false, 30)).toEqual([]);
    expect(m.id).toBe(2);
    m.requestSwitch(1, 3, 40);
    expect(m.confirm(true, 50)).toEqual([{ type: 'main', personId: 1 }, { type: 'reset', personId: 1 }]);
    expect(m.id).toBe(1);
  });

  it('a main player gone for over 3 s is released; strings stay', () => {
    const m = new MainPlayer();
    m.update(persons([1, 2]), [1], 2, 0);
    expect(m.update(persons([2]), [], 2, 2900)).toEqual([]);
    expect(m.update(persons([2]), [], 2, 3100)).toEqual([{ type: 'released', personId: 1 }]);
    expect(m.id).toBeNull();
  });

  it('after a release, the next pincher takes over: confirm if strings exist, auto-switch after 8 s', () => {
    const m = new MainPlayer();
    m.update(persons([1, 2]), [1], 2, 0);
    m.update(persons([2]), [], 2, 3100);
    expect(m.update(persons([2]), [2], 2, 3200)).toEqual([{ type: 'confirm', personId: 2, reason: 'takeover' }]);
    expect(m.update(persons([2]), [], 2, 11300)).toEqual([{ type: 'main', personId: 2 }, { type: 'reset', personId: 2 }]);
  });

  it('after a release with no strings left, the next pincher just takes over', () => {
    const m = new MainPlayer();
    m.update(persons([1, 2]), [1], 0, 0);
    m.update(persons([2]), [], 0, 3100);
    expect(m.update(persons([2]), [2], 0, 3200)).toEqual([{ type: 'main', personId: 2 }]);
  });
});

describe('play engine with two people (synthetic)', () => {
  /** Person A on the left (x≈0.25), person B on the right (x≈0.75), each with two hands, as the camera sees them. */
  function frame(aPinch: boolean, bPinch: boolean): HandFrame[] {
    const L = (x: number, p: boolean) => placed(p ? pinching(OPEN_HAND, 'index') : OPEN_HAND, x, 0.8, 0.6);
    const R = (x: number, p: boolean) => placed(p ? pinching(otherHand(), 'index') : otherHand(), x, 0.8, 0.6);
    return [L(0.15, aPinch), R(0.33, aPinch), L(0.67, bPinch), R(0.85, bPinch)];
  }
  // Pose results every 198 ms, the first at 99 ms: new hands are shown after 3 detections (66 ms; TRACKING.features.confirmFrames).
  const POSES = [
    { wrists: [{ x: 0.15, y: 0.8 }, { x: 0.33, y: 0.8 }], centre: { x: 0.24, y: 0.4 }, box: { x0: 0.05, y0: 0.1, x1: 0.45, y1: 1 } },
    { wrists: [{ x: 0.67, y: 0.8 }, { x: 0.85, y: 0.8 }], centre: { x: 0.76, y: 0.4 }, box: { x0: 0.55, y0: 0.1, x1: 0.95, y1: 1 } },
  ];

  it('only the main player makes strings; the others are grey', () => {
    const hp = new HandPersistence({ imageSize: () => SOURCE_640 });
    const e = new PlayEngine();
    let out;
    for (let t = 0; t <= 1500; t += 33) {
      // B pinches first (from 100 ms), A pinches later (from 700 ms).
      const hands = frame(t >= 700, t >= 100 && t < 600);
      out = e.update({ t, hands: hp.update(hands, t), size: SOURCE_640, mirrored: true, poses: t % 198 === 99 ? POSES : null });
    }
    expect(e.persons.filter((p) => p.handIds.length).length).toBe(2);
    const main = e.player.id;
    expect(main).not.toBeNull();
    // B made the string; A pinching later made nothing.
    expect(e.board.strings).toHaveLength(1);
    const greyHands = out!.hands.filter((h) => !h.main);
    expect(greyHands).toHaveLength(2);
    for (const h of greyHands) expect(h.colour).toEqual({ grey: 1 });
    void moved;
  });

  it('a pose result before the hands are shown does not make people swap ids later (identity follows the hands)', () => {
    const hp = new HandPersistence({ imageSize: () => SOURCE_640 });
    const e = new PlayEngine();
    const owners: string[] = [];
    for (let t = 0; t <= 1500; t += 33) {
      // The first pose result at t = 0, before any hand is confirmed; then every 198 ms.
      e.update({ t, hands: hp.update(frame(false, t >= 300 && t < 900), t), size: SOURCE_640, mirrored: true, poses: t % 198 === 0 ? POSES : null });
      if (t >= 300) owners.push(e.persons.filter((p) => p.handIds.length).map((p) => `${p.id}:${[...p.handIds].sort()}`).sort().join(' '));
    }
    expect(new Set(owners).size).toBe(1);
    expect(e.board.strings).toHaveLength(1);
  });

  it('switching to the other person clears the strings (after confirming)', () => {
    const hp = new HandPersistence({ imageSize: () => SOURCE_640 });
    const e = new PlayEngine();
    // Let go at 600 ms; the string pins after the re-grab grace (GESTURES.string.regrabMs).
    for (let t = 0; t <= 1500; t += 33) e.update({ t, hands: hp.update(frame(false, t >= 100 && t < 600), t), size: SOURCE_640, mirrored: true, poses: t % 198 === 99 ? POSES : null });
    expect(e.board.pinnedCount).toBe(1);
    const other = e.persons.find((p) => p.id !== e.player.id && p.handIds.length)!.id;
    const ask = e.requestSwitch(other, 1533);
    expect(ask.player).toEqual([{ type: 'confirm', personId: other, reason: 'switch' }]);
    const yes = e.confirm(true, 1566);
    expect(yes.strings.map((s) => s.type)).toEqual(['removed']);
    expect(e.player.id).toBe(other);
  });
});
