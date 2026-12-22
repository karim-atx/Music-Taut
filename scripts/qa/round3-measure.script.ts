/**
 * Round 3 measurements (docs/history/qa/round1-synthesis.md, docs/history/qa/round1-results.md).
 * Runs unchanged on the code before Round 3 (bef5a0e) and after, so the
 * before/after numbers come from one method.
 *
 *   npx vitest run --config scripts/vitest.config.ts round3-measure
 *   (PINCH_MODE=fingers for the classifier-only finger mode; OUT=path to write)
 *
 * Part A, touch: recall (share of pinch-and-hold time the asked finger is
 *   held; picker mode also "any pinch"), wrong finger, false pinches per
 *   minute (onsets in open/move/point/flick/swipe steps) and the median delay
 *   from contact, per view and device (both pinch tests per device).
 * Part B, strings: each recording drives the real StringBoard with the
 *   recorded hands plus a stand-in second hand that pinches whenever the
 *   recorded hand starts a pinch (3 palm lengths to the right). It holds
 *   through the recorded hand's slips in hold steps, and lets go when the
 *   recorded hand lets go outside them (a deliberate release, as a player's
 *   other hand would; QA round 2). Then:
 *   - accidental releases: pinch drops during hold segments (pinch and hold,
 *     keep pinching while turning, Angles test holds), per minute of holding;
 *   - wrong-length pins: the recorded hand's string end pinned during a hold
 *     segment (it stopped following the hand for good), per minute;
 *   - pin error at deliberate releases (the Release step after a hold): the
 *     pinned end against the pinch point when the Release card appeared,
 *     palm lengths;
 *   - release delay: Release card to the pinch ending, and to the end actually
 *     pinned (QA round 2; both include reaction time);
 *   - wrong-length pins are counted by when the end slipped (QA round 2), and
 *     index-only releases are reported for picker mode;
 *   - false-hold share: time a pinch is held during open, move, point and
 *     swipe steps (300 ms trimmed at each end).
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { PinchTracker, pinchPoint } from '../../src/gestures/pinch';
import { palmLength } from '../../src/gestures/engine';
import { StringBoard, type StringHand, type TautString } from '../../src/model/strings';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { toSpace } from '../../src/tracking/space';
import { LM } from '../../src/tracking/types';
import type { Finger } from '../../src/model/instruments';
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import { loadFixture } from '../../tests/helpers/fixtures';
import { evaluate, replay, type EvalResult } from '../../tests/helpers/pinchEval';

const MODE = (process.env.PINCH_MODE ?? 'picker') as 'picker' | 'fingers';
const GROUPS = {
  laptop: { pinch: ['pinch-test/laptop', 'pinch-test/laptop-2'], all: ['pinch-test/laptop', 'pinch-test/laptop-2', 'angles/laptop', 'quality/laptop-480-gpu'] },
  phone: { pinch: ['pinch-test/phone', 'pinch-test/phone-2'], all: ['pinch-test/phone', 'pinch-test/phone-2', 'angles/phone', 'quality/phone-480-gpu'] },
} as const;

function tracker(): PinchTracker {
  const t = new PinchTracker();
  (t as unknown as { setPicker?: (on: boolean) => void }).setPicker?.(MODE === 'picker');
  return t;
}

const q = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]! : NaN);
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : '–');
const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : '–');

// ---------- Part A ----------
function partA(): string[] {
  const out = [`== A. Touch (${MODE} mode): recall % (picker: asked finger / any pinch), wrong finger %, missed steps, median delay ms, per view ==`];
  for (const [device, g] of Object.entries(GROUPS)) {
    const acc: Record<string, { ms: number; ok: number; wrong: number; missed: number; steps: number; delays: number[] }> = {};
    let fMs = 0;
    let fOn = 0;
    for (const name of g.pinch) {
      const r: EvalResult = evaluate(loadFixture(name), tracker());
      for (const [k, c] of Object.entries(r.cells)) {
        const view = k.split('|')[1]!;
        for (const key of [view, `${k.split('|')[0]}|${view}`]) {
          const a = (acc[key] ??= { ms: 0, ok: 0, wrong: 0, missed: 0, steps: 0, delays: [] });
          a.ms += c.ms;
          a.ok += c.correctMs;
          a.wrong += c.wrongMs;
          a.missed += c.missed;
          a.steps += c.steps;
          a.delays.push(...c.delays);
        }
      }
      for (const v of Object.values(r.falses)) {
        fMs += v.ms;
        fOn += v.onsets;
      }
    }
    const row = (k: string) => {
      const a = acc[k];
      if (!a) return `${k} –`;
      const anyP = MODE === 'picker' ? `/${f0((100 * (a.ok + a.wrong)) / a.ms)}` : '';
      return `${k} ${f0((100 * a.ok) / a.ms)}${anyP}% wrong ${f0((100 * a.wrong) / a.ms)}% missed ${a.missed}/${a.steps} delay ${f0(q(a.delays, 0.5))}`;
    };
    out.push(`${device}: false pinches ${f2((fOn * 60000) / Math.max(1, fMs))}/min`);
    for (const v of ['palm', 'side', 'back', 'far']) out.push(`  ${row(v)}`);
    for (const f of ['index', 'middle', 'ring', 'pinky']) out.push(`    ${['palm', 'side', 'back'].map((v) => row(`${f}|${v}`)).join(' | ')}`);
  }
  return out;
}

// ---------- Part B ----------
interface Seg {
  finger: Finger;
  startMs: number;
  endMs: number;
  lastStep: number;
}
function holdSegments(rec: LandmarkRecording): Seg[] {
  const segs: Seg[] = [];
  let cur: Seg | null = null;
  for (const s of rec.pinchTest?.steps ?? []) {
    const hold = !!s.finger && (s.kind === 'pinch' || s.kind === 'turn' || s.kind === 'angle');
    if (!hold) {
      cur = null;
      continue;
    }
    if (cur && cur.finger === s.finger && Math.abs(s.startMs - cur.endMs) < 50 && s.kind !== 'pinch') {
      cur.endMs = s.endMs;
      cur.lastStep = s.step;
      continue;
    }
    cur = { finger: s.finger!, startMs: s.startMs, endMs: s.endMs, lastStep: s.step };
    segs.push(cur);
  }
  return segs;
}

interface Acc {
  holdMs: number;
  drops: number;
  wrongPins: number;
  regrabs: number;
  pinErr: number[];
  relDelay: number[];
  falseMs: number;
  openMs: number;
  /** QA round 2: Release card → the end actually pinned. */
  pinDelay: number[];
  /** QA round 2: index-finger hold segments only (what picker play asks for). */
  idxHoldMs: number;
  idxDrops: number;
}

const FAKE = -1;
function partB(name: string, acc: Acc): void {
  const rec = loadFixture(name);
  const size = { width: rec.source.width, height: rec.source.height };
  const frames = replay(rec, tracker());
  const steps = rec.pinchTest?.steps ?? [];
  const segs = holdSegments(rec);
  const holds = (states: Map<number, { finger: Finger | null }>, f: Finger) =>
    [...states.values()].some((s) => s.finger !== null && (MODE === 'picker' || s.finger === f));
  // Accidental releases (tracker level) and hold time.
  const holdWindows: [number, number][] = [];
  for (const seg of segs) {
    const endT = seg.endMs - 200;
    const i0 = frames.findIndex((f) => f.t >= seg.startMs);
    let det = -1;
    for (let i = i0; i >= 0 && i < frames.length && frames[i]!.t <= endT; i++) if (holds(frames[i]!.states, seg.finger)) { det = i; break; }
    if (det < 0) continue;
    holdWindows.push([frames[det]!.t, endT]);
    acc.holdMs += endT - frames[det]!.t;
    if (seg.finger === 'index') acc.idxHoldMs += endT - frames[det]!.t;
    let was = true;
    for (let i = det; i < frames.length && frames[i]!.t <= endT; i++) {
      const now = holds(frames[i]!.states, seg.finger);
      if (was && !now) {
        acc.drops++;
        if (seg.finger === 'index') acc.idxDrops++;
      }
      was = now;
    }
  }
  const inHold = (t: number) => holdWindows.some(([a, b]) => t >= a && t <= b);
  // The board with a stand-in second hand.
  const board = new StringBoard();
  board.setPicker('guitar');
  /** The stand-in hand; `open`: it has let go (it stays in view). */
  let fake: { serial: number; since: number; point: { x: number; y: number }; palm: number; open?: boolean } | null = null;
  let fakeSerial = 0;
  let realEnd: 'a' | 'b' | null = null;
  let live: TautString | null = null;
  /** When the recorded hand's end last started slipping (QA round 2: wrong pins are counted by slip time). */
  let slipT: number | null = null;
  const lastSerial = new Map<number, number>();
  /** The pinch point (of the hand holding the string end) when the last Release card appeared. */
  let cardPoint: { step: number; p: { x: number; y: number }; palm: number } | null = null;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]!;
    const hands: StringHand[] = [];
    const pointNow = new Map<number, { p: { x: number; y: number }; palm: number }>();
    for (const h of f.hands) {
      const s = f.states.get(h.id) as { finger: Finger | null; since?: number | null; serial: number; closed?: boolean } | undefined;
      if (!s) continue;
      const palm = palmLength(h.hand, size);
      const point = s.finger ? toSpace(pinchPoint(h.hand, s.finger), size) : toSpace(h.hand.landmarks[LM.WRIST]!, size);
      if (s.finger) pointNow.set(h.id, { p: point, palm });
      hands.push({ id: h.id, finger: s.finger, pinchSince: s.since ?? null, pinchSerial: s.serial, point, palm, ...(s.closed !== undefined ? { closed: s.closed } : {}) } as StringHand);
      // A new pinch with no live string: the stand-in hand pinches with it.
      if (s.finger && s.serial !== lastSerial.get(h.id) && !board.live && !fake) {
        fake = { serial: ++fakeSerial, since: s.since ?? f.t, point: { x: point.x + 3 * palm, y: point.y }, palm };
      }
      lastSerial.set(h.id, s.serial);
    }
    if (fake) hands.push({ id: FAKE, finger: fake.open ? null : 'index', pinchSince: fake.open ? null : fake.since, pinchSerial: fake.serial, point: fake.point, palm: fake.palm, closed: !fake.open } as StringHand);
    const events = board.update(hands, f.t);
    for (const e of events) {
      if (e.type === 'created') {
        live = e.string;
        realEnd = e.string.aHand === FAKE ? 'b' : 'a';
      }
      if (e.type === 'end' && e.what === 'regrab' && live && e.end === realEnd) {
        acc.regrabs++;
        slipT = null;
      }
      if (e.type === 'end' && e.what === 'slip' && live && e.end === realEnd) {
        slipT = f.t;
        // A deliberate release (outside a hold step): the stand-in hand lets go with it, as a player's other hand would.
        if (fake && !inHold(f.t)) fake.open = true;
      }
      if (e.type === 'end' && e.what === 'pinned' && e.end === realEnd) {
        // The recorded hand's end is pinned for good.
        const at = slipT ?? f.t;
        if (inHold(at)) acc.wrongPins++;
        const rel = steps.find((st) => st.kind === 'release' && at >= st.startMs && at <= st.endMs + 1500);
        const p = e.string[realEnd];
        if (rel && cardPoint && cardPoint.step === rel.step) acc.pinErr.push(Math.hypot(p.x - cardPoint.p.x, p.y - cardPoint.p.y) / cardPoint.palm);
        if (rel && f.t - rel.startMs < 5000) acc.pinDelay.push(f.t - rel.startMs);
        slipT = null;
        if (fake) fake.open = true; // the stand-in lets go too
      }
      if (e.type === 'cancelled' || e.type === 'pinned') {
        live = null;
        realEnd = null;
        fake = null;
      }
    }
    // The point the string end's hand was pinching at just before each Release card.
    const nextRel = steps.find((st) => st.kind === 'release' && frames[i + 1] && frames[i + 1]!.t >= st.startMs && f.t < st.startMs);
    if (nextRel && live && realEnd) {
      const id = (realEnd === 'a' ? live.aHand : live.bHand) ?? -2;
      const pt = pointNow.get(id);
      cardPoint = pt ? { step: nextRel.step, ...pt } : null;
    }
  }
  // Release delay: Release card to the pinch ending.
  for (const seg of segs) {
    const rel = steps.find((s) => s.step === seg.lastStep + 1 && s.kind === 'release');
    if (!rel) continue;
    const r0 = frames.findIndex((f) => f.t >= rel.startMs);
    if (r0 < 1 || !holds(frames[r0 - 1]!.states, seg.finger)) continue;
    const end = frames.slice(r0).find((f) => !holds(f.states, seg.finger));
    if (end && end.t - rel.startMs < 4000) acc.relDelay.push(end.t - rel.startMs);
  }
  // False holds.
  for (let i = 0; i < frames.length - 1; i++) {
    const l = frames[i]!.label;
    if (!l || !['open', 'move', 'point', 'point-flick', 'swipe'].includes(l.kind)) continue;
    const st = steps.find((s) => s.step === l.step);
    if (!st || frames[i]!.t < st.startMs + 300 || frames[i]!.t > st.endMs - 300) continue;
    const dt = Math.min(200, frames[i + 1]!.t - frames[i]!.t);
    acc.openMs += dt;
    if ([...frames[i]!.states.values()].some((s) => s.finger !== null)) acc.falseMs += dt;
  }
}

/** GEST='{"pinch":{"release":{"holdMs":150}}}' overrides gesture settings (deep merge) for experiments. */
function deepMerge(a: Record<string, unknown>, b: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(b)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object') deepMerge(a[k] as Record<string, unknown>, v as Record<string, unknown>);
    else a[k] = v;
  }
}

it('round 3 measurements', async () => {
  applyProfile(PROFILES.new);
  /** TRACK='{"oneEuro":{"image":{"beta":5}}}' overrides tracking settings (deep merge), after the profile. */
  if (process.env.TRACK) {
    const { TRACKING } = await import('../../src/tracking/config');
    deepMerge(TRACKING as unknown as Record<string, unknown>, JSON.parse(process.env.TRACK));
  }
  if (process.env.GEST) {
    const { GESTURES } = await import('../../src/gestures/config');
    deepMerge(GESTURES as unknown as Record<string, unknown>, JSON.parse(process.env.GEST));
  }
  const out: string[] = [`Round 3 measurements, ${MODE} mode. scripts/qa/round3-measure.script.ts`, '', ...partA(), ''];
  out.push('== B. Strings: accidental releases/min of holding, wrong-length pins/min (by slip time), re-grabs, pin error at deliberate release (palm lengths, median / p90), Release card → pinch end and → end pinned (median / p90 ms), index-only releases, false-hold % ==');
  for (const [device, g] of Object.entries(GROUPS)) {
    const acc: Acc = { holdMs: 0, drops: 0, wrongPins: 0, regrabs: 0, pinErr: [], relDelay: [], falseMs: 0, openMs: 0, pinDelay: [], idxHoldMs: 0, idxDrops: 0 };
    for (const name of g.all) partB(name, acc);
    const min = acc.holdMs / 60000;
    out.push(
      `${device}: holding ${(acc.holdMs / 1000).toFixed(0)} s; accidental releases ${acc.drops} = ${f2(acc.drops / min)}/min; wrong-length pins ${acc.wrongPins} = ${f2(acc.wrongPins / min)}/min; re-grabs ${acc.regrabs}; ` +
        `pin error n ${acc.pinErr.length} median ${f2(q(acc.pinErr, 0.5))} p90 ${f2(q(acc.pinErr, 0.9))}; card → pinch end median ${f0(q(acc.relDelay, 0.5))} p90 ${f0(q(acc.relDelay, 0.9))}; card → pinned median ${f0(q(acc.pinDelay, 0.5))} p90 ${f0(q(acc.pinDelay, 0.9))}; ` +
        `index-only releases ${acc.idxDrops} = ${f2(acc.idxDrops / (acc.idxHoldMs / 60000))}/min; false-hold ${f2((100 * acc.falseMs) / Math.max(1, acc.openMs))}%`,
    );
  }
  const text = out.join('\n') + '\n';
  writeFileSync(process.env.OUT ?? `scripts/qa/round3-measure-${MODE}.txt`, text);
  console.log('RES\n' + text);
});
