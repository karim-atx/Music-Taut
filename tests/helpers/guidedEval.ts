/**
 * Guided play: the main measure of recognition (recognition audit). Each
 * "Make a … string" card asks for an instrument; the outcome is the
 * instrument of the first string made during the card (or no string).
 * Guided play recordings are test data only: never used for training or
 * tuning.
 *
 * Outcomes come from replaying the recording's raw landmarks through the
 * play pipeline (the same code as live; dev/decisionLog.ts checks they match
 * the logged live decisions), optionally with another classifier, so models
 * can be compared on the same play.
 *
 * Per-stage breakdown of every wrong or missing string: the first stage of
 * the pipeline that went wrong (PLAN.md, Testing):
 * 1. hand lost: fewer than two hands tracked for most of the card, or a
 *    hand lost and found again (a new id) while it should have been pinching;
 * 2. landmarks: the tracked landmarks never show the asked-for finger
 *    touching the thumb (another finger is closer to the thumb, or none
 *    gets near), so no classifier could tell;
 * 3. classifier: the landmarks show the contact, but the classifier never
 *    gives the asked-for finger the `on` probability (or gives another
 *    finger more);
 * 4. temporal: the classifier gave the asked-for finger `on` or more, but no
 *    pinch of that finger started (stability time, margin, fast motion,
 *    pointing), or another finger's pinch started first;
 * 5. string: both hands pinched the right fingers, but no string or the
 *    wrong one (not within 300 ms of each other, or not the main player).
 */
import { replayDecisions } from '../../src/dev/decisionLog';
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import { GESTURES } from '../../src/gestures/config';
import { HandPoseTracker } from '../../src/gestures/handPose';
import { pinchInputHand, type PinchOptions } from '../../src/gestures/pinch';
import { gap } from '../../src/gestures/pinchScore';
import { FINGERS, INSTRUMENTS, instrument, type Finger, type InstrumentId } from '../../src/model/instruments';
import { stepBounds } from './pinchEval';

export type Stage = 'hand lost' | 'landmarks' | 'classifier' | 'temporal' | 'string';
export const STAGES: readonly Stage[] = ['hand lost', 'landmarks', 'classifier', 'temporal', 'string'];

export interface Task {
  step: number;
  asked: InstrumentId;
  orientation: string;
  moving: boolean;
  /** Instrument of the first string made during the card, or null. */
  made: InstrumentId | null;
  fingersRead: [Finger, Finger] | null;
  /** For a wrong or missing string: the first stage that went wrong. */
  cause: Stage | null;
  /** A few words on why. */
  why: string;
}

export interface GuidedResult {
  tasks: Task[];
}

/** Extra time after a card for the string to be made (the pluck card follows), ms. */
export const MAKE_GRACE_MS = 600;
/** Gap (hand sizes, the smaller of image and world) at which the landmarks show a contact. */
export const CONTACT_GAP = 0.3;

interface HandTrace {
  id: number;
  frames: { t: number; status: string; scores: Record<Finger, number>; finger: Finger | null; serial: number; main: boolean; gaps: Record<Finger, number> | null }[];
}

/** Replays a guided-play recording and judges every "make" card. */
export function evaluateGuided(rec: LandmarkRecording, pinch: PinchOptions = {}): GuidedResult {
  const bounds = stepBounds(rec);
  const aspectOf = (w: number, h: number) => w / h;
  let size = { width: rec.source.width, height: rec.source.height };
  // Per step: per hand id, the trace; and string events.
  const traces = new Map<number, Map<number, HandTrace>>();
  const created = new Map<number, { t: number; instrument: InstrumentId; fingers: [Finger, Finger] }>();
  const poses = new Map<number, HandPoseTracker>();
  const stepOfT = (t: number) => {
    for (const s of rec.pinchTest?.steps ?? []) if (s.kind === 'make' && t >= s.startMs && t < s.endMs + MAKE_GRACE_MS) return s.step;
    return null;
  };
  const cfg = pinch.cfg ?? GESTURES.pinch;
  replayDecisions(rec, {
    pinch,
    every: true,
    onFrame: (i, p, out) => {
      const f = rec.frames[i]!;
      if (f.size) size = { ...f.size };
      const step = stepOfT(f.t);
      if (step === null) return;
      for (const e of out.strings) if (e.type === 'created' && !created.has(step)) created.set(step, { t: f.t, instrument: e.string.instrument, fingers: [...e.string.fingers] });
      const byStep = traces.get(step) ?? new Map<number, HandTrace>();
      traces.set(step, byStep);
      for (const h of out.hands) {
        const tr = p.tracked.find((x) => x.id === h.id);
        let gaps: Record<Finger, number> | null = null;
        if (tr && tr.status === 'tracked') {
          let pose = poses.get(h.id);
          if (!pose) poses.set(h.id, (pose = new HandPoseTracker()));
          const hand = pinchInputHand(tr, cfg);
          const ps = pose.update(hand, aspectOf(size.width, size.height));
          if (ps.size > 0 && ps.scale > 0) gaps = Object.fromEntries(FINGERS.map((x) => [x, gap(hand, x, ps, aspectOf(size.width, size.height))])) as Record<Finger, number>;
        }
        const trace = byStep.get(h.id) ?? { id: h.id, frames: [] };
        trace.frames.push({ t: f.t, status: tr?.status ?? 'gone', scores: { ...h.pinch.scores }, finger: h.pinch.finger, serial: h.pinch.serial, main: h.main, gaps });
        byStep.set(h.id, trace);
      }
    },
  });

  const tasks: Task[] = [];
  for (const s of rec.pinchTest?.steps ?? []) {
    if (s.kind !== 'make' || !s.instrument || !bounds.has(s.step)) continue;
    const c = created.get(s.step) ?? null;
    const task: Task = {
      step: s.step,
      asked: s.instrument,
      orientation: s.orientation ?? 'none',
      moving: s.moving === true,
      made: c?.instrument ?? null,
      fingersRead: c?.fingers ?? null,
      cause: null,
      why: '',
    };
    if (task.made !== task.asked) Object.assign(task, diagnose(task, [...(traces.get(s.step)?.values() ?? [])], cfg, rec.pinchTest?.mode === 'picker'));
    tasks.push(task);
  }
  return { tasks };
}

/** Which finger each of the two playing hands should pinch (the asked pair, matched to the hands as well as possible). */
function assignFingers(asked: InstrumentId, hands: HandTrace[], picker: boolean): Map<number, Finger> {
  const [a, b] = picker ? (['index', 'index'] as const) : instrument(asked).fingers;
  const out = new Map<number, Finger>();
  const [h1, h2] = hands;
  if (!h1) return out;
  if (!h2) return out.set(h1.id, a);
  // Match each hand to the finger its landmarks came closest to touching.
  const closest = (h: HandTrace, f: Finger) => Math.min(...h.frames.map((x) => x.gaps?.[f] ?? Infinity));
  const straight = closest(h1, a) + closest(h2, b);
  const crossed = closest(h1, b) + closest(h2, a);
  return straight <= crossed ? out.set(h1.id, a).set(h2.id, b) : out.set(h1.id, b).set(h2.id, a);
}

function diagnose(task: Task, all: HandTrace[], cfg: typeof GESTURES.pinch, picker: boolean): Pick<Task, 'cause' | 'why'> {
  // The two main-player hands seen longest during the card.
  const hands = all
    .filter((h) => h.frames.some((f) => f.main) || all.every((x) => x.frames.every((f) => !f.main)))
    .sort((x, y) => y.frames.filter((f) => f.status === 'tracked').length - x.frames.filter((f) => f.status === 'tracked').length)
    .slice(0, 2);
  const frames = Math.max(1, ...all.map((h) => h.frames.length));
  // 1. Hand lost.
  const tracked = hands.map((h) => h.frames.filter((f) => f.status === 'tracked').length);
  if (hands.length < 2 || tracked.some((n) => n < frames * 0.5)) {
    return { cause: 'hand lost', why: `${hands.length} hand(s) tracked; tracked in ${tracked.map((n) => Math.round((100 * n) / frames)).join('% and ')}% of the card` };
  }
  const want = assignFingers(task.asked, hands, picker);
  const on = () => (cfg.detector === 'model' ? cfg.model.on : cfg.on);
  const steps: string[] = [];
  let worst: Stage = 'string';
  for (const h of hands) {
    const f = want.get(h.id)!;
    const stage = handStage(h, f, on());
    steps.push(`${f}: ${stage.why}`);
    if (STAGES.indexOf(stage.stage) < STAGES.indexOf(worst)) worst = stage.stage;
  }
  if (worst === 'string') {
    // Both hands pinched the right fingers: why no (right) string?
    const starts = hands.map((h) => {
      const f = want.get(h.id)!;
      return firstPinchOf(h)?.finger === f ? firstPinchOf(h)!.t : NaN;
    });
    const apart = Math.abs(starts[0]! - starts[1]!);
    const main = hands.every((h) => h.frames.some((x) => x.main));
    steps.push(!main ? 'not both hands of the main player' : `pinches started ${Number.isFinite(apart) ? Math.round(apart) : '?'} ms apart (limit ${GESTURES.string.armWindowMs})`);
  }
  return { cause: worst, why: steps.join('; ') };
}

/** The first pinch that started during the card (a pinch count above the card's first frame). */
function firstPinchOf(h: HandTrace): HandTrace['frames'][number] | undefined {
  const s0 = h.frames[0]?.serial ?? 0;
  return h.frames.find((x) => x.finger && x.serial > s0);
}

/** The first stage that went wrong for one hand that should pinch finger `f`. */
function handStage(h: HandTrace, f: Finger, on: number): { stage: Stage; why: string } {
  const tracked = h.frames.filter((x) => x.status === 'tracked');
  // Did this hand's first pinch in the card use the right finger?
  const firstPinch = firstPinchOf(h);
  if (firstPinch?.finger === f) return { stage: 'string', why: 'pinched the right finger' };
  // A new id in the middle of the card (lost and found) shows as a short trace.
  const withGaps = tracked.filter((x) => x.gaps);
  if (!withGaps.length) return { stage: 'hand lost', why: 'no tracked frames' };
  // 2. Landmarks: the asked-for finger never the closest to the thumb, or never near.
  const contact = withGaps.filter((x) => FINGERS.every((g) => g === f || x.gaps![f] <= x.gaps![g]) && x.gaps![f] <= CONTACT_GAP);
  if (!contact.length) {
    const best = Math.min(...withGaps.map((x) => x.gaps![f]));
    const closer = FINGERS.filter((g) => g !== f && Math.min(...withGaps.map((x) => x.gaps![g])) < best);
    return { stage: 'landmarks', why: `thumb never closest to ${f} (closest ${best.toFixed(2)} hand sizes${closer.length ? `; ${closer.join(', ')} closer` : ''})` };
  }
  // 3. Classifier: during those contact frames, the asked-for finger never reaches `on`, or another finger beats it.
  const good = contact.filter((x) => x.scores[f] >= on && FINGERS.every((g) => g === f || x.scores[f] >= x.scores[g]));
  if (!good.length) {
    const top = Math.max(...contact.map((x) => x.scores[f]));
    return { stage: 'classifier', why: `${f} at most ${top.toFixed(2)} while the landmarks showed contact (${contact.length} frames)` };
  }
  // 4. Temporal: the classifier was right for some frames, but no pinch of f started first.
  return { stage: 'temporal', why: `${f} ≥ ${on} on ${good.length} frames, but ${firstPinch?.finger ? `${firstPinch.finger} started first` : 'no pinch started'}` };
}

/** Summary tables: correct first try, wrong instrument, no string, per orientation; stage counts; instrument confusion. */
export function guidedReport(title: string, r: GuidedResult): string {
  const lines = [`--- ${title}: correct first try / wrong instrument / no string (of tasks)`];
  const groups: [string, (t: Task) => boolean][] = [
    ['palm', (t) => t.orientation === 'palm' && !t.moving],
    ['side', (t) => t.orientation === 'side' && !t.moving],
    ['back', (t) => t.orientation === 'back' && !t.moving],
    ['moving', (t) => t.moving],
    ['all', () => true],
  ];
  const pc = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');
  for (const [name, pick] of groups) {
    const ts = r.tasks.filter(pick);
    const ok = ts.filter((t) => t.made === t.asked).length;
    const wrong = ts.filter((t) => t.made && t.made !== t.asked).length;
    const none = ts.filter((t) => !t.made).length;
    lines.push(`  ${name.padEnd(7)} ${pc(ok, ts.length).padStart(4)} / ${pc(wrong, ts.length).padStart(4)} / ${pc(none, ts.length).padStart(4)} (${ts.length})`);
  }
  const bad = r.tasks.filter((t) => t.made !== t.asked);
  lines.push(`  causes of ${bad.length} wrong or missing strings: ${STAGES.map((s) => `${s} ${bad.filter((t) => t.cause === s).length}`).join(', ')}`);
  const ids = INSTRUMENTS.map((i) => i.id);
  lines.push(`  asked \\ made ${[...ids, 'none'].map((x) => x.padStart(7)).join('')}`);
  for (const a of ids) {
    const row = [...ids, null].map((m) => String(r.tasks.filter((t) => t.asked === a && t.made === m).length).padStart(7));
    lines.push(`  ${a.padEnd(12)} ${row.join('')}`);
  }
  return lines.join('\n');
}

/**
 * Guided play version 2 (tasks that wait for the player, with Retry and
 * Skip): per view and mode, the share of tasks made on the first try, the
 * average tries per task, the share skipped (by Skip or the time limit) and
 * the wrong-instrument tries. From the results saved with the recording;
 * older files (fixed-time cards, no `guidedPlay`) give null: use
 * `evaluateGuided` and `guidedReport` for them.
 */
export interface TriesRow {
  group: string;
  tasks: number;
  firstTry: number;
  avgTries: number;
  skipped: number;
  wrongTries: number;
}

export function guidedTries(recs: readonly LandmarkRecording[]): TriesRow[] | null {
  const all = recs.flatMap((r) => (r.guidedPlay ? r.guidedPlay.tasks.map((t) => ({ ...t, mode: r.guidedPlay!.mode })) : []));
  if (!all.length) return null;
  const rows: TriesRow[] = [];
  const modes = [...new Set(all.map((t) => t.mode))];
  // Make tasks and stretch-and-pin tasks (QA round 2) are reported apart: "first try" means a pin near the target there.
  for (const kind of ['make', 'pin'] as const)
  for (const mode of modes)
    for (const view of ['palm', 'side', 'back', 'all'] as const) {
      const ts = all.filter((t) => t.mode === mode && (view === 'all' || t.orientation === view) && (t.targetNote !== undefined) === (kind === 'pin'));
      if (!ts.length) continue;
      rows.push({
        group: `${kind === 'pin' ? 'pin ' : ''}${mode} ${view}`,
        tasks: ts.length,
        firstTry: ts.filter((t) => t.outcome === 'success' && t.tries === 1).length / ts.length,
        avgTries: ts.reduce((s, t) => s + t.tries, 0) / ts.length,
        skipped: ts.filter((t) => t.outcome !== 'success').length / ts.length,
        wrongTries: ts.reduce((s, t) => s + t.wrongTries, 0),
      });
    }
  return rows;
}

export function guidedTriesReport(title: string, rows: TriesRow[]): string {
  const pc = (x: number) => `${Math.round(100 * x)}%`;
  const lines = [`--- ${title}: first try / average tries / skipped (Skip or time limit) / wrong-instrument tries`];
  for (const r of rows) lines.push(`  ${r.group.padEnd(13)} ${pc(r.firstTry).padStart(4)} / ${r.avgTries.toFixed(1).padStart(4)} / ${pc(r.skipped).padStart(4)} / ${String(r.wrongTries).padStart(3)} (${r.tasks} tasks)`);
  return lines.join('\n');
}
