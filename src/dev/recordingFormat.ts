/**
 * The JSON file the landmark recorder writes and the replayer reads.
 * Pure logic (no DOM), so it is unit-tested.
 */
import { HAND_ANGLES } from '../tracking/types';
import type { FrameLoop } from './loopStats';
import { LANDMARKS_PER_HAND, type FrameLabel, type HandFrame, type LandmarkFrame, type Point3, type PoseFrame, type SourceInfo } from '../tracking/types';
import type { PinchTestInfo } from './pinchTest';
import type { DecisionLogInfo, FrameDecision } from './decisionLog';
import type { GuidedOutcome, GuidedPlayInfo, GuidedTaskResult } from './guidedSession';
import { INSTRUMENTS, type InstrumentId } from '../model/instruments';

export const RECORDING_FORMAT = 'taut-landmarks';
export const RECORDING_VERSION = 1;

export interface LandmarkRecording {
  format: typeof RECORDING_FORMAT;
  version: typeof RECORDING_VERSION;
  /** When the recording started (ISO 8601, local time with offset). */
  recordedAt: string;
  /** Camera resolution, mirroring, frame rate, and detection delegate and thread at recording time. */
  source: SourceInfo;
  /** Frames in order; `t` is ms since the first frame of the recording. */
  frames: LandmarkFrame[];
  /** Guided tests (pinch test, pinch test 2, guided play) only: the steps and when each ran. Frames carry a `label` too. */
  pinchTest?: PinchTestInfo;
  /** Recorded with the decision log on (dev/decisionLog.ts): settings, player actions and "Wrong instrument?" labels. Frames carry a `decision` too. */
  decisionLog?: DecisionLogInfo;
  /** Guided play (version 2, tasks that wait for the player): the mode, and per task the outcome, tries and instruments made. Older Guided play files have only `pinchTest`. */
  guidedPlay?: GuidedPlayInfo;
}

/** e.g. taut-recording-2026-12-17-0215.json (local time). */
export function recordingFileName(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return (
    `taut-recording-${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}` +
    `-${p(date.getHours())}${p(date.getMinutes())}.json`
  );
}

/** ISO 8601 timestamp in local time with the UTC offset, e.g. 2026-12-17T02:15:04+01:00. */
export function localIsoString(date: Date): string {
  const p = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const off = -date.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return (
    `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}` +
    `T${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}` +
    `${sign}${p(off / 60)}:${p(off % 60)}`
  );
}

export class RecordingError extends Error {}

function fail(msg: string): never {
  throw new RecordingError(msg);
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function parsePoints(v: unknown, where: string): Point3[] {
  if (!Array.isArray(v) || v.length !== LANDMARKS_PER_HAND) {
    fail(`${where}: expected ${LANDMARKS_PER_HAND} points`);
  }
  return v.map((p: unknown, i) => {
    const q = p as Partial<Point3> | null;
    if (!q || !isNum(q.x) || !isNum(q.y) || !isNum(q.z)) fail(`${where}[${i}]: not a point`);
    return { x: q.x, y: q.y, z: q.z };
  });
}

function parseHand(v: unknown, where: string): HandFrame {
  const h = v as Partial<Record<keyof HandFrame, unknown>> | null;
  if (!h || typeof h !== 'object') fail(`${where}: not a hand`);
  const hd = h.handedness as { label?: unknown; score?: unknown } | undefined;
  if (!hd || typeof hd.label !== 'string' || !isNum(hd.score)) fail(`${where}.handedness: missing label or score`);
  return {
    landmarks: parsePoints(h.landmarks, `${where}.landmarks`),
    worldLandmarks: parsePoints(h.worldLandmarks, `${where}.worldLandmarks`),
    handedness: { label: hd.label, score: hd.score },
    ...(h.source === 'zoom' || h.source === 'refind' || h.source === 'seed' ? { source: h.source } : {}),
  };
}

function parsePoses(v: unknown): PoseFrame[] | null {
  if (!Array.isArray(v)) return null;
  const pt = (p: unknown) => {
    const q = p as { x?: unknown; y?: unknown } | null;
    return q && isNum(q.x) && isNum(q.y) ? { x: q.x, y: q.y } : null;
  };
  const out: PoseFrame[] = [];
  for (const x of v) {
    const q = x as Partial<Record<keyof PoseFrame, unknown>> | null;
    const centre = pt(q?.centre);
    const b = q?.box as Partial<PoseFrame['box']> | undefined;
    if (!q || !centre || !Array.isArray(q.wrists) || !b || !isNum(b.x0) || !isNum(b.y0) || !isNum(b.x1) || !isNum(b.y1)) continue;
    const pose: PoseFrame = { wrists: q.wrists.map(pt), centre, box: { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 } };
    if (isNum(q.shoulderWidth)) pose.shoulderWidth = q.shoulderWidth;
    if (Array.isArray(q.hands))
      pose.hands = q.hands.map((h) => {
        const r = h as { x?: unknown; y?: unknown; size?: unknown } | null;
        return r && isNum(r.x) && isNum(r.y) && isNum(r.size) ? { x: r.x, y: r.y, size: r.size } : null;
      });
    out.push(pose);
  }
  return out;
}

const KINDS = ['intro', 'get-ready', 'open', 'pinch', 'release', 'move', 'point', 'point-flick', 'swipe', 'come-back', 'turn', 'make', 'pluck', 'angle'];
const INSTRUMENT_IDS: readonly string[] = INSTRUMENTS.map((i) => i.id);
const SIDES = ['right', 'left', 'both'];
const ORIENTS = ['palm', 'side', 'back', null];
const FINGER_NAMES = ['index', 'middle', 'ring', 'pinky', null];

function parseLabel(v: unknown): FrameLabel | null {
  const l = v as Partial<FrameLabel> | null;
  if (!l || typeof l !== 'object' || !isNum(l.step)) return null;
  if (!KINDS.includes(l.kind as string) || !SIDES.includes(l.hand as string)) return null;
  if (!ORIENTS.includes(l.orientation ?? null) || !FINGER_NAMES.includes(l.finger ?? null)) return null;
  const out: FrameLabel = { step: l.step, kind: l.kind!, hand: l.hand!, orientation: l.orientation ?? null, finger: l.finger ?? null };
  if (l.far === true) out.far = true;
  if (typeof l.instrument === 'string' && INSTRUMENT_IDS.includes(l.instrument)) out.instrument = l.instrument as InstrumentId;
  if (l.moving === true) out.moving = true;
  if (typeof l.angle === 'string' && (HAND_ANGLES as readonly string[]).includes(l.angle)) out.angle = l.angle;
  return out;
}

const OUTCOMES: readonly GuidedOutcome[] = ['success', 'skipped', 'timeout'];

function parseGuidedPlay(v: unknown): GuidedPlayInfo | null {
  const g = v as Partial<GuidedPlayInfo> | null;
  if (!g || typeof g !== 'object' || g.version !== 2 || (g.mode !== 'fingers' && g.mode !== 'picker') || !isNum(g.seed) || !isNum(g.taskMs) || !Array.isArray(g.tasks)) return null;
  const tasks = g.tasks.flatMap((x): GuidedTaskResult[] => {
    const t = x as Partial<GuidedTaskResult> | null;
    if (!t || !isNum(t.task) || !isNum(t.step) || !INSTRUMENT_IDS.includes(t.instrument as string)) return [];
    if (t.orientation !== 'palm' && t.orientation !== 'side' && t.orientation !== 'back') return [];
    if (!OUTCOMES.includes(t.outcome as GuidedOutcome) || !isNum(t.tries) || !isNum(t.wrongTries) || !isNum(t.noStringTries) || !isNum(t.timeMs) || !Array.isArray(t.made)) return [];
    const made = t.made.filter((m): m is InstrumentId => typeof m === 'string' && INSTRUMENT_IDS.includes(m));
    const r: GuidedTaskResult = { task: t.task, step: t.step, instrument: t.instrument!, orientation: t.orientation, outcome: t.outcome!, tries: t.tries, wrongTries: t.wrongTries, noStringTries: t.noStringTries, made, timeMs: t.timeMs };
    // Stretch-and-pin tasks (QA round 2).
    if (isNum(t.targetNote)) {
      r.targetNote = t.targetNote;
      r.pinned = Array.isArray(t.pinned) ? t.pinned.filter(isNum) : [];
    }
    return [r];
  });
  return { version: 2, mode: g.mode, seed: g.seed, taskMs: g.taskMs, tasks };
}

/** Checks a parsed JSON value and returns a typed recording, or throws RecordingError. */
export function parseRecording(json: unknown): LandmarkRecording {
  const r = json as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') fail('Not a JSON object');
  if (r.format !== RECORDING_FORMAT) fail('Not a Taut landmark recording');
  if (r.version !== RECORDING_VERSION) fail(`Unsupported recording version ${String(r.version)}`);
  if (typeof r.recordedAt !== 'string') fail('recordedAt missing');
  const s = r.source as Partial<SourceInfo> | undefined;
  if (!s || !isNum(s.width) || !isNum(s.height) || s.width <= 0 || s.height <= 0) {
    fail('source.width and source.height must be positive numbers');
  }
  if (typeof s.mirrored !== 'boolean') fail('source.mirrored missing');
  if (!Array.isArray(r.frames)) fail('frames missing');

  let lastT = -Infinity;
  const frames = r.frames.map((f: unknown, i): LandmarkFrame => {
    const fr = f as Partial<Record<keyof LandmarkFrame, unknown>> | null;
    if (!fr || !isNum(fr.t)) fail(`frames[${i}].t missing`);
    if (fr.t < lastT) fail(`frames[${i}].t goes backwards`);
    lastT = fr.t;
    if (!Array.isArray(fr.hands)) fail(`frames[${i}].hands missing`);
    const frame: LandmarkFrame = {
      t: fr.t,
      hands: fr.hands.map((h: unknown, j) => parseHand(h, `frames[${i}].hands[${j}]`)),
    };
    if (isNum(fr.detectionMs)) frame.detectionMs = fr.detectionMs;
    const label = parseLabel(fr.label);
    if (label) frame.label = label;
    const poses = parsePoses(fr.poses);
    if (poses) frame.poses = poses;
    const loop = fr.loop as Partial<FrameLoop> | undefined;
    if (loop && isNum(loop.lagMs) && isNum(loop.mainMs) && isNum(loop.skipped)) {
      const l: FrameLoop = { lagMs: loop.lagMs, mainMs: loop.mainMs, skipped: loop.skipped };
      if (isNum(loop.workerMs)) l.workerMs = loop.workerMs;
      const r = loop.refind as Partial<NonNullable<FrameLoop['refind']>> | undefined;
      if (r && isNum(r.crops) && isNum(r.found) && isNum(r.ms)) l.refind = { crops: r.crops, found: r.found, ms: r.ms };
      frame.loop = l;
    }
    const size = fr.size as { width?: unknown; height?: unknown } | undefined;
    if (size && isNum(size.width) && isNum(size.height) && size.width > 0 && size.height > 0) frame.size = { width: size.width, height: size.height };
    if (fr.screen === null) frame.screen = null;
    else {
      const sc = fr.screen as { width?: unknown; height?: unknown; margin?: unknown } | undefined;
      if (sc && isNum(sc.width) && isNum(sc.height) && isNum(sc.margin)) frame.screen = { width: sc.width, height: sc.height, margin: sc.margin };
    }
    const d = fr.decision as Partial<FrameDecision> | undefined;
    if (d && typeof d === 'object' && Array.isArray(d.hands) && Array.isArray(d.strings) && Array.isArray(d.plucks) && Array.isArray(d.player)) frame.decision = d as FrameDecision;
    return frame;
  });

  const source: SourceInfo = { width: s.width, height: s.height, mirrored: s.mirrored };
  if (isNum(s.frameRate)) source.frameRate = s.frameRate;
  if (s.delegate === 'GPU' || s.delegate === 'CPU') source.delegate = s.delegate;
  if (s.thread === 'worker' || s.thread === 'main') source.thread = s.thread;
  if (typeof s.camera === 'string') source.camera = s.camera;
  if (typeof s.tier === 'string') source.tier = s.tier;
  if (typeof s.device === 'string') source.device = s.device;
  const out: LandmarkRecording = { format: RECORDING_FORMAT, version: RECORDING_VERSION, recordedAt: r.recordedAt, source, frames };
  const pt = r.pinchTest as Partial<PinchTestInfo> | undefined;
  if (pt && pt.version === 1 && isNum(pt.speed) && Array.isArray(pt.steps)) {
    const steps = pt.steps.flatMap((x) => {
      const l = parseLabel(x);
      const q = x as { startMs?: unknown; endMs?: unknown };
      return l && isNum(q.startMs) && isNum(q.endMs) ? [{ ...l, startMs: q.startMs, endMs: q.endMs }] : [];
    });
    out.pinchTest = { version: 1, speed: pt.speed, steps };
    if (typeof pt.test === 'string') out.pinchTest.test = pt.test;
    if (isNum(pt.seed)) out.pinchTest.seed = pt.seed;
    if (pt.mode === 'fingers' || pt.mode === 'picker') out.pinchTest.mode = pt.mode;
  }
  const dl = r.decisionLog as Partial<DecisionLogInfo> | undefined;
  if (dl && dl.version === 1 && Array.isArray(dl.actions)) {
    out.decisionLog = {
      version: 1,
      settings: dl.settings && typeof dl.settings === 'object' ? dl.settings : {},
      actions: dl.actions.filter((a) => a && isNum(a.t) && isNum(a.afterFrame) && a.action && typeof a.action.type === 'string'),
      wrongInstrument: Array.isArray(dl.wrongInstrument) ? dl.wrongInstrument.filter((w) => w && isNum(w.t) && isNum(w.stringId)) : [],
    };
  }
  const gp = parseGuidedPlay(r.guidedPlay);
  if (gp) out.guidedPlay = gp;
  return out;
}

/**
 * Index of the frame to show at `elapsedMs` into a replay: the last frame whose
 * timestamp is not after `elapsedMs`. Returns -1 before the first frame.
 */
export function frameIndexAt(frames: readonly LandmarkFrame[], elapsedMs: number): number {
  let lo = 0;
  let hi = frames.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid]!.t <= elapsedMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}
