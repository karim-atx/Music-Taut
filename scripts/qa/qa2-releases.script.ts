/**
 * QA-2 (round 1): accidental pinch releases while the player holds a pinch,
 * what triggered each one, how far the pinch point moves in the release
 * window (the length error a pinned string end would get), and the effect of
 * more forgiving release rules (simulated as a layer on top of the app's own
 * pinch tracker, without changing app code).
 *
 * Run: npx vitest run --config scripts/vitest.config.ts qa2-releases
 * Output: scripts/qa/qa2-releases.txt
 *
 * Hold segments: consecutive labelled steps where the player is told to keep
 * a pinch: "pinch and hold" (2 s), "keep pinching and slowly turn side-on"
 * (Pinch test 2, 3 s, after its pinch step), Angles test cards while holding
 * the index pinch, Quality check pinches (6 s). Window: from the first frame
 * any hand holds the asked finger to 200 ms before the segment ends.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { PinchTracker, isFist, pinchPoint, type PinchState } from '../../src/gestures/pinch';
import { segDist2 } from '../../src/gestures/pinchScore';
import { HandPoseTracker } from '../../src/gestures/handPose';
import { palmLength } from '../../src/gestures/engine';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { LM, type FrameLabel } from '../../src/tracking/types';
import { toSpace } from '../../src/tracking/space';
import type { Finger } from '../../src/model/instruments';
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import type { TrackedHand } from '../../src/tracking/coasting';
import { loadFixture } from '../../tests/helpers/fixtures';
import { activeHand, replay } from '../../tests/helpers/pinchEval';

const TIP: Record<Finger, number> = { index: LM.INDEX_TIP, middle: LM.MIDDLE_TIP, ring: LM.RING_TIP, pinky: LM.PINKY_TIP };
const GROUPS: Record<string, string[]> = {
  laptop: ['pinch-test/laptop', 'pinch-test/laptop-2', 'angles/laptop', 'quality/laptop-480-gpu'],
  phone: ['pinch-test/phone', 'pinch-test/phone-2', 'angles/phone', 'quality/phone-480-gpu'],
};

interface Seg {
  finger: Finger;
  hand: string;
  orient: string;
  kinds: string;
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
    if (cur && cur.hand === s.hand && cur.finger === s.finger && Math.abs(s.startMs - cur.endMs) < 50 && s.kind !== 'pinch') {
      cur.endMs = s.endMs;
      cur.lastStep = s.step;
      if (!cur.kinds.includes(s.kind)) cur.kinds += '+' + s.kind;
      continue;
    }
    cur = { finger: s.finger!, hand: s.hand, orient: s.far ? 'far' : (s.orientation ?? '?'), kinds: s.kind, startMs: s.startMs, endMs: s.endMs, lastStep: s.step };
    segs.push(cur);
  }
  return segs;
}

const poseTrackers = new Map<number, HandPoseTracker>();
/** Thumb tip to the finger's end bone in the image, in hand sizes (as pinch.ts pairGaps). */
function imageGap(h: TrackedHand, f: Finger, aspect: number): number {
  let p = poseTrackers.get(h.id);
  if (!p) poseTrackers.set(h.id, (p = new HandPoseTracker()));
  const pose = p.update(h.contact, aspect);
  const l = h.contact.landmarks;
  return segDist2(l[LM.THUMB_TIP]!, l[TIP[f] - 1]!, l[TIP[f]]!, aspect) / pose.scale / pose.size;
}

const q = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]! : NaN);
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : '–');
const f0 = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : '–');

interface Frame {
  t: number;
  label: FrameLabel | undefined;
  hands: TrackedHand[];
  states: Map<number, PinchState>;
}

/** Pinch point in camera space and the palm length there (as engine.ts StringHand). */
function anchor(h: TrackedHand, f: Finger, size: { width: number; height: number }) {
  return { p: toSpace(pinchPoint(h.hand, f), size), palm: palmLength(h.hand, size) };
}
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------------- the forgiving layer ----------------
interface LayerCfg {
  name: string;
  /** Release level for the finger's probability (null: the app's own `off`). */
  off: number | null;
  /** Low this long releases (without `open`). */
  releaseMs: number;
  /** If set: release only when the image gap also opened by this many hand sizes since its smallest value, sustained `openMs` ... */
  open: number | null;
  openMs: number;
  /** ... or after the score has been low this long anyway. */
  maxLowMs: number;
  /** A held hand that is lost (id gone) keeps its anchor this long, and a hand found near it takes it over. */
  lossGraceMs: number;
  rebindPalms: number;
  /** Hold on "some finger touches" (1 − p(none)) instead of the held finger's own probability. */
  anyFinger?: boolean;
  /** Count a frame as low only if "no pinch" also has at least this probability (a neighbour finger taking the probability does not release). */
  noneAtLeast?: number;
}

interface Hold {
  id: number;
  finger: Finger;
  lowSince: number | null;
  openSince: number | null;
  minGap: number;
  lostSince: number | null;
  last: { x: number; y: number } | null;
  palm: number;
}

/** Per frame: which hand ids the layer holds, with which finger. */
function runLayer(frames: Frame[], cfg: LayerCfg, aspect: number, size: { width: number; height: number }): Map<number, Finger>[] {
  const holds: Hold[] = [];
  const lastSerial = new Map<number, number>();
  const out: Map<number, Finger>[] = [];
  for (const f of frames) {
    const byId = new Map(f.hands.map((h) => [h.id, h]));
    for (let i = holds.length - 1; i >= 0; i--) {
      const hd = holds[i]!;
      let h = byId.get(hd.id);
      if (!h && cfg.lossGraceMs > 0 && hd.last) {
        // Rebind to a new hand near the anchor that no other hold owns.
        const cand = f.hands.find((x) => !holds.some((o) => o.id === x.id) && dist(anchor(x, hd.finger, size).p, hd.last!) <= cfg.rebindPalms * hd.palm);
        if (cand) {
          hd.id = cand.id;
          h = cand;
        }
      }
      if (!h) {
        hd.lostSince ??= f.t;
        if (f.t - hd.lostSince >= cfg.lossGraceMs) holds.splice(i, 1);
        continue;
      }
      hd.lostSince = null;
      if (h.status !== 'tracked') continue;
      const s = f.states.get(h.id)!;
      const off = cfg.off ?? s.thresholds[hd.finger].off;
      const sc = cfg.anyFinger ? s.scores.index + s.scores.middle + s.scores.ring + s.scores.pinky : s.scores[hd.finger];
      const pNone = 1 - (s.scores.index + s.scores.middle + s.scores.ring + s.scores.pinky);
      const low = (sc < off && (cfg.noneAtLeast === undefined || pNone >= cfg.noneAtLeast)) || isFist(h.contact);
      const g = imageGap(h, hd.finger, aspect);
      if (!low) {
        hd.minGap = Math.min(hd.minGap, g);
        hd.lowSince = null;
        hd.openSince = null;
        const a = anchor(h, hd.finger, size);
        hd.last = a.p;
        hd.palm = a.palm;
        continue;
      }
      hd.lowSince ??= f.t;
      let release: boolean;
      if (cfg.open === null) release = f.t - hd.lowSince >= cfg.releaseMs;
      else {
        if (g - hd.minGap >= cfg.open) hd.openSince ??= f.t;
        else hd.openSince = null;
        release = (hd.openSince !== null && f.t - hd.openSince >= cfg.openMs) || f.t - hd.lowSince >= cfg.maxLowMs;
      }
      if (release) holds.splice(i, 1);
    }
    for (const h of f.hands) {
      const s = f.states.get(h.id);
      if (!s) continue;
      const before = lastSerial.get(h.id);
      lastSerial.set(h.id, s.serial);
      if (s.finger && before !== undefined && s.serial > before && !holds.some((o) => o.id === h.id)) {
        const a = anchor(h, s.finger, size);
        holds.push({ id: h.id, finger: s.finger, lowSince: null, openSince: null, minGap: imageGap(h, s.finger, aspect), lostSince: null, last: a.p, palm: a.palm });
      } else if (s.finger && before === undefined && !holds.some((o) => o.id === h.id)) {
        const a = anchor(h, s.finger, size);
        holds.push({ id: h.id, finger: s.finger, lowSince: null, openSince: null, minGap: imageGap(h, s.finger, aspect), lostSince: null, last: a.p, palm: a.palm });
      }
    }
    out.push(new Map(holds.map((hd) => [hd.id, hd.finger])));
  }
  return out;
}

// ---------------- measurement ----------------
interface Drop {
  rec: string;
  t: number;
  orient: string;
  segOrient: string;
  segKinds: string;
  finger: Finger;
  cause: string;
  gapMs: number;
  censored: boolean;
  lenErr: number;
  regrab: number;
  openedBy: number;
}

interface GroupAcc {
  holdMs: number;
  segs: number;
  missed: number;
  drops: Drop[];
  relDelay: number[];
  relErrLast: number[];
  relErrBefore: number[];
  relErrStepStart: number[];
  relErrRewind150: number[];
  relErrRewind250: number[];
  relErrClosed: number[];
  falseHoldMs: number;
  openMs: number;
}

/** Held finger per frame from a held-map sequence: does any hand hold finger f? */
function heldAny(m: Map<number, Finger>, f: Finger) {
  for (const v of m.values()) if (v === f) return true;
  return false;
}

function measure(name: string, rec: LandmarkRecording, held: Map<number, Finger>[], frames: Frame[], acc: GroupAcc, detail: boolean) {
  const size = { width: rec.source.width, height: rec.source.height };
  const aspect = size.width / size.height;
  const steps = rec.pinchTest?.steps ?? [];
  const segs = holdSegments(rec);
  const idx = (t: number) => frames.findIndex((f) => f.t >= t);
  for (const seg of segs) {
    acc.segs++;
    const i0 = idx(seg.startMs);
    const endT = seg.endMs - 200;
    let det = -1;
    for (let i = i0; i >= 0 && i < frames.length && frames[i]!.t <= endT; i++)
      if (heldAny(held[i]!, seg.finger)) {
        det = i;
        break;
      }
    if (det < 0) {
      acc.missed++;
      continue;
    }
    acc.holdMs += endT - frames[det]!.t;
    let prevHolder: number | null = null;
    for (let i = det; i < frames.length && frames[i]!.t <= endT; i++) {
      const f = frames[i]!;
      const holderNow = [...held[i]!].find(([, v]) => v === seg.finger)?.[0] ?? null;
      if (holderNow !== null) {
        prevHolder = holderNow;
        continue;
      }
      if (prevHolder === null) continue;
      // A drop at frame i: find the gap end.
      let j = i + 1;
      while (j < frames.length && frames[j]!.t <= endT && !heldAny(held[j]!, seg.finger)) j++;
      const censored = !(j < frames.length && frames[j]!.t <= endT);
      const gapMs = (censored ? endT : frames[j]!.t) - f.t;
      const hNow = f.hands.find((h) => h.id === prevHolder);
      const s = f.states.get(prevHolder);
      const prevF = frames[i - 1]!;
      let pi = i - 1;
      while (pi > 0 && !frames[pi]!.hands.some((h) => h.id === prevHolder)) pi--;
      const hPrev = frames[pi]!.hands.find((h) => h.id === prevHolder);
      if (!hPrev) {
        prevHolder = null;
        continue;
      }
      const sPrev = prevF.states.get(prevHolder);
      let cause: string;
      if (!hNow || !s) cause = 'hand lost (new id)';
      else if (s.uncertainWhy === 'edge') cause = 'cut off at image edge';
      else if (isFist(hNow.contact)) cause = 'fist rule';
      else if (sPrev?.heldThroughTurn) cause = s.heldThroughTurn ? 'rotation hold ran out (4 s)' : `rotation hold ended: read ${s.orientation} again while the score was still low`;
      else {
        const sc = s.scores;
        const rival = (['index', 'middle', 'ring', 'pinky'] as Finger[]).filter((x) => x !== seg.finger).sort((a, b) => sc[b] - sc[a])[0]!;
        cause = sc[rival] >= sc[seg.finger] && sc[rival] >= 0.2 ? `score low: other finger (${rival}) took the probability` : 'score low: "no pinch" won';
      }
      // Length error: pinned at the last held frame; intended at the last frame before the score went low.
      let k = pi;
      while (k > det && frames[k]!.states.get(prevHolder) && frames[k]!.states.get(prevHolder)!.scores[seg.finger] < frames[k]!.states.get(prevHolder)!.thresholds[seg.finger].off) k--;
      const hk = frames[k]!.hands.find((h) => h.id === prevHolder) ?? hPrev;
      const pinned = anchor(hPrev, seg.finger, size);
      const before = anchor(hk, seg.finger, size);
      const lenErr = dist(pinned.p, before.p) / pinned.palm;
      let regrab = NaN;
      if (!censored) {
        const h2 = [...held[j]!].find(([, v]) => v === seg.finger)!;
        const hh = frames[j]!.hands.find((h) => h.id === h2[0]);
        if (hh) regrab = dist(anchor(hh, seg.finger, size).p, pinned.p) / pinned.palm;
      }
      const openedBy = hNow ? imageGap(hNow, seg.finger, aspect) : NaN;
      acc.drops.push({ rec: name, t: f.t, orient: s?.orientation ?? sPrev?.orientation ?? '?', segOrient: seg.orient, segKinds: seg.kinds, finger: seg.finger, cause, gapMs, censored, lenErr, regrab, openedBy });
      prevHolder = null;
      i = j - 1;
    }
    // Intended release: the step after the segment.
    const rel = steps.find((s) => s.step === seg.lastStep + 1 && s.kind === 'release');
    if (!rel) continue;
    const r0 = idx(rel.startMs);
    if (r0 < 1 || !heldAny(held[r0 - 1]!, seg.finger)) continue;
    const holder = [...held[r0 - 1]!].find(([, v]) => v === seg.finger)![0];
    // Gap series on the holder over the release step (+1 s after it).
    const series: { i: number; g: number }[] = [];
    let minHold = Infinity;
    for (let i = Math.max(det, idx(seg.endMs - 600)); i < r0; i++) {
      const h = frames[i]!.hands.find((x) => x.id === holder);
      if (h && h.status === 'tracked') minHold = Math.min(minHold, imageGap(h, seg.finger, aspect));
    }
    for (let i = r0; i < frames.length && frames[i]!.t <= rel.endMs + 1000; i++) {
      const h = frames[i]!.hands.find((x) => x.id === holder);
      if (h && h.status === 'tracked') series.push({ i, g: imageGap(h, seg.finger, aspect) });
    }
    if (!series.length || !Number.isFinite(minHold)) continue;
    const maxG = Math.max(...series.map((x) => x.g));
    if (maxG - minHold < 0.15) continue; // never clearly opened
    const openAt = series.find((x) => x.g >= minHold + 0.5 * (maxG - minHold))!;
    let relI = -1;
    for (let i = r0; i < frames.length && frames[i]!.t <= rel.endMs + 3000; i++)
      if (!heldAny(held[i]!, seg.finger)) {
        relI = i;
        break;
      }
    if (relI < 0) continue;
    acc.relDelay.push(frames[relI]!.t - frames[openAt.i]!.t);
    const hLast = frames[relI - 1]!.hands.find((h) => h.id === holder);
    const hStart = frames[r0 - 1]!.hands.find((h) => h.id === holder);
    // "Before the release started": the last frame before the gap began to open (gap within 25% of the way up).
    const startOpen = series.find((x) => x.g >= minHold + 0.25 * (maxG - minHold))!;
    const hBefore = frames[Math.max(r0 - 1, startOpen.i - 1)]!.hands.find((h) => h.id === holder);
    if (hLast && hStart && hBefore) {
      const pinned = anchor(hLast, seg.finger, size);
      const truth = anchor(hStart, seg.finger, size);
      const before = anchor(hBefore, seg.finger, size);
      acc.relErrLast.push(dist(pinned.p, truth.p) / truth.palm);
      acc.relErrBefore.push(dist(before.p, truth.p) / truth.palm);
      // Online rule: pin at the last frame whose image gap was still within 0.08 hand sizes of the hold's smallest gap ("still closed").
      {
        let k = relI - 1;
        while (k > r0 - 1) {
          const hk = frames[k]!.hands.find((h) => h.id === holder);
          if (hk && hk.status === 'tracked' && imageGap(hk, seg.finger, aspect) <= minHold + 0.08) break;
          k--;
        }
        const hk = frames[k]!.hands.find((h) => h.id === holder);
        if (hk) acc.relErrClosed.push(dist(anchor(hk, seg.finger, size).p, truth.p) / truth.palm);
      }
      // Practical rule: pin at where the end was N ms before the release frame (a short ring buffer).
      for (const [ms, arr] of [[150, acc.relErrRewind150], [250, acc.relErrRewind250]] as const) {
        let k = relI - 1;
        while (k > r0 - 1 && frames[k]!.t > frames[relI]!.t - ms) k--;
        const hk = frames[k]!.hands.find((h) => h.id === holder);
        if (hk) arr.push(dist(anchor(hk, seg.finger, size).p, truth.p) / truth.palm);
      }
    }
  }
  // False holds: time any hand holds a pinch during open / move / point / swipe steps (edges trimmed 300 ms).
  for (let i = 0; i < frames.length - 1; i++) {
    const l = rec.frames[i]!.label;
    if (!l || !['open', 'move', 'point', 'point-flick', 'swipe'].includes(l.kind)) continue;
    const st = steps.find((s) => s.step === l.step);
    if (!st || frames[i]!.t < st.startMs + 300 || frames[i]!.t > st.endMs - 300) continue;
    const dt = Math.min(200, frames[i + 1]!.t - frames[i]!.t);
    acc.openMs += dt;
    if (held[i]!.size) acc.falseHoldMs += dt;
  }
  if (detail) void 0;
}

const newAcc = (): GroupAcc => ({ holdMs: 0, segs: 0, missed: 0, drops: [], relDelay: [], relErrLast: [], relErrBefore: [], relErrStepStart: [], relErrRewind150: [], relErrRewind250: [], relErrClosed: [], falseHoldMs: 0, openMs: 0 });

function summary(label: string, a: GroupAcc): string[] {
  const out: string[] = [];
  const min = a.holdMs / 60000;
  const d = a.drops;
  const gaps = d.map((x) => x.gapMs);
  out.push(
    `${label}: hold segments ${a.segs} (never detected ${a.missed}), hold time ${(a.holdMs / 1000).toFixed(0)} s; drops ${d.length} = ${(d.length / min).toFixed(1)}/min; ` +
      `gap median ${f0(q(gaps, 0.5))} ms, p90 ${f0(q(gaps, 0.9))} ms; gaps <300 ms ${d.filter((x) => x.gapMs < 300).length}, <700 ms ${d.filter((x) => x.gapMs < 700).length}, <1500 ms ${d.filter((x) => x.gapMs < 1500).length}, never re-held in the window ${d.filter((x) => x.censored).length}`,
  );
  const lens = d.map((x) => x.lenErr);
  const reg = d.map((x) => x.regrab).filter(Number.isFinite);
  out.push(`  length error if pinned at the drop (pinch point moved in the low window), palm lengths: median ${f1(q(lens, 0.5))}, p90 ${f1(q(lens, 0.9))}, max ${f1(q(lens, 1))}; re-grab point vs pinned point: median ${f1(q(reg, 0.5))}, p90 ${f1(q(reg, 0.9))}`);
  out.push(`  intended releases: n ${a.relDelay.length}, delay from "half open" to release median ${f0(q(a.relDelay, 0.5))} ms, p90 ${f0(q(a.relDelay, 0.9))} ms; false-hold share of open/move/point/swipe time ${((100 * a.falseHoldMs) / Math.max(1, a.openMs)).toFixed(1)}%`);
  if (a.relErrLast.length)
    out.push(
      `  length error at intended release (pinned point vs point when the release card appeared), palm lengths: pinned at last held frame median ${f1(q(a.relErrLast, 0.5))} p90 ${f1(q(a.relErrLast, 0.9))}; pinned at the frame before opening began median ${f1(q(a.relErrBefore, 0.5))} p90 ${f1(q(a.relErrBefore, 0.9))}; pinned 150 ms before the release frame median ${f1(q(a.relErrRewind150, 0.5))} p90 ${f1(q(a.relErrRewind150, 0.9))}; 250 ms before median ${f1(q(a.relErrRewind250, 0.5))} p90 ${f1(q(a.relErrRewind250, 0.9))}; last "still closed" frame (gap ≤ hold min + 0.08) median ${f1(q(a.relErrClosed, 0.5))} p90 ${f1(q(a.relErrClosed, 0.9))}`,
    );
  return out;
}

it('qa2 releases', () => {
  applyProfile(PROFILES.new);
  const out: string[] = ['QA-2 accidental releases (tracking profile "new", shipped classifier and rules). Generated by scripts/qa/qa2-releases.script.ts', ''];
  const layers: LayerCfg[] = [
    { name: 'L0 layer ≈ current (off = app, 80 ms, no loss grace)', off: null, releaseMs: 80, open: null, openMs: 0, maxLowMs: 0, lossGraceMs: 0, rebindPalms: 0 },
    { name: 'L1 off = app, release after 250 ms low', off: null, releaseMs: 250, open: null, openMs: 0, maxLowMs: 0, lossGraceMs: 0, rebindPalms: 0 },
    { name: 'L2 off 0.10, release after 300 ms low', off: 0.1, releaseMs: 300, open: null, openMs: 0, maxLowMs: 0, lossGraceMs: 0, rebindPalms: 0 },
    { name: 'L3 low AND gap opened ≥0.25 hand sizes for 150 ms (or low 1.5 s)', off: null, releaseMs: 0, open: 0.25, openMs: 150, maxLowMs: 1500, lossGraceMs: 0, rebindPalms: 0 },
    { name: 'L4 = L3 + loss grace 700 ms, rebind within 1 palm', off: null, releaseMs: 0, open: 0.25, openMs: 150, maxLowMs: 1500, lossGraceMs: 700, rebindPalms: 1 },
    { name: 'L5 = L1 + loss grace 700 ms, rebind within 1 palm', off: null, releaseMs: 250, open: null, openMs: 0, maxLowMs: 0, lossGraceMs: 700, rebindPalms: 1 },
    { name: 'L7 any finger: 1 − p(none) below off for 80 ms', off: null, releaseMs: 80, open: null, openMs: 0, maxLowMs: 0, lossGraceMs: 0, rebindPalms: 0, anyFinger: true },
    { name: 'L8 any finger, low 250 ms', off: null, releaseMs: 250, open: null, openMs: 0, maxLowMs: 0, lossGraceMs: 0, rebindPalms: 0, anyFinger: true },
    { name: 'L9 any finger AND gap opened ≥0.25 for 150 ms (or low 1.5 s) + loss grace 700 ms', off: null, releaseMs: 0, open: 0.25, openMs: 150, maxLowMs: 1500, lossGraceMs: 700, rebindPalms: 1, anyFinger: true },
    { name: 'L10 held finger below off AND p(none) ≥ 0.5, 80 ms', off: null, releaseMs: 80, open: null, openMs: 0, maxLowMs: 0, lossGraceMs: 0, rebindPalms: 0, noneAtLeast: 0.5 },
    { name: 'L11 = L10 AND gap opened ≥0.25 for 150 ms (or low 1.5 s) + loss grace 700 ms', off: null, releaseMs: 0, open: 0.25, openMs: 150, maxLowMs: 1500, lossGraceMs: 700, rebindPalms: 1, noneAtLeast: 0.5 },
    { name: 'L12 = L10 with 200 ms', off: null, releaseMs: 200, open: null, openMs: 0, maxLowMs: 0, lossGraceMs: 0, rebindPalms: 0, noneAtLeast: 0.5 },
    { name: 'L13 low AND gap opened ≥0.25 for 150 ms (or low 4 s) + loss grace 700 ms', off: null, releaseMs: 0, open: 0.25, openMs: 150, maxLowMs: 4000, lossGraceMs: 700, rebindPalms: 1 },
    { name: 'L6 low AND gap opened ≥0.15 for 100 ms (or low 1 s) + loss grace 700 ms', off: null, releaseMs: 0, open: 0.15, openMs: 100, maxLowMs: 1000, lossGraceMs: 700, rebindPalms: 1 },
  ];
  const causesAll: Record<string, Record<string, number>> = {};
  const byOrient: Record<string, Record<string, number>> = {};
  const layerAcc: Record<string, Record<string, GroupAcc>> = {};
  const appAcc: Record<string, GroupAcc> = {};
  const dropList: string[] = [];
  for (const [group, names] of Object.entries(GROUPS)) {
    appAcc[group] = newAcc();
    for (const name of names) {
      poseTrackers.clear();
      const rec = loadFixture(name);
      const size = { width: rec.source.width, height: rec.source.height };
      const aspect = size.width / size.height;
      const frames = replay(rec, new PinchTracker()) as unknown as Frame[];
      const held = frames.map((f) => new Map([...f.states].filter(([, s]) => s.finger).map(([id, s]) => [id, s.finger!])));
      const one = newAcc();
      measure(name, rec, held, frames, one, true);
      // Where the shipped app's false holds are: step kind and orientation, active hand or the other hand.
      const fh: Record<string, { ms: number; held: number }> = {};
      for (let i = 0; i < frames.length - 1; i++) {
        const l = frames[i]!.label as { kind: string; orientation: string | null; step: number } | undefined;
        if (!l || !['open', 'move', 'point', 'point-flick', 'swipe'].includes(l.kind)) continue;
        const st = (rec.pinchTest?.steps ?? []).find((x) => x.step === l.step);
        if (!st || frames[i]!.t < st.startMs + 300 || frames[i]!.t > st.endMs - 300) continue;
        const dt = Math.min(200, frames[i + 1]!.t - frames[i]!.t);
        const act = activeHand(frames[i]!.hands);
        const k = `${l.kind}/${l.orientation ?? '-'}`;
        const e = (fh[k] ??= { ms: 0, held: 0 });
        e.ms += dt;
        const who = [...frames[i]!.states].filter(([, s]) => s.finger).map(([id]) => (id === act?.id ? 'active' : 'other'));
        if (who.length) {
          e.held += dt;
          for (const w of new Set(who)) {
            const kk = `${k} held by ${w} hand`;
            (fh[kk] ??= { ms: 0, held: 0 }).held += dt;
          }
        }
      }
      out.push(`  ${name} false-hold time by step: ` + Object.entries(fh).map(([k, v]) => (k.includes('held by') ? `${k} ${(v.held / 1000).toFixed(1)} s` : `${k} ${((100 * v.held) / v.ms).toFixed(0)}% of ${(v.ms / 1000).toFixed(0)} s`)).join('; '));
      for (const k of Object.keys(one) as (keyof GroupAcc)[]) {
        const v = one[k];
        if (Array.isArray(v)) (appAcc[group]![k] as unknown[]).push(...v);
        else (appAcc[group]![k] as number) += v as number;
      }
      out.push(...summary(`  ${name}`, one));
      for (const d of one.drops) {
        ((causesAll[group] ??= {})[d.cause] ??= 0), causesAll[group]![d.cause]!++;
        ((byOrient[group] ??= {})[`${d.segOrient} step, read ${d.orient}`] ??= 0), byOrient[group]![`${d.segOrient} step, read ${d.orient}`]!++;
        dropList.push(`  ${d.rec} t ${(d.t / 1000).toFixed(1)} s ${d.finger} [${d.segKinds}] ${d.segOrient}→${d.orient}: ${d.cause}; gap ${d.gapMs.toFixed(0)} ms${d.censored ? ' (not re-held)' : ''}; len err ${f1(d.lenErr)}; image gap at drop ${f1(d.openedBy)}`);
      }
      for (const L of layers) {
        poseTrackers.clear();
        const lh = runLayer(frames, L, aspect, size);
        poseTrackers.clear();
        const a = ((layerAcc[L.name] ??= {})[group] ??= newAcc());
        const one2 = newAcc();
        measure(name, rec, lh, frames, one2, false);
        for (const k of Object.keys(one2) as (keyof GroupAcc)[]) {
          const v = one2[k];
          if (Array.isArray(v)) (a[k] as unknown[]).push(...v);
          else (a[k] as number) += v as number;
        }
      }
    }
  }
  out.push('', '== App as shipped, per device ==');
  for (const [g, a] of Object.entries(appAcc)) out.push(...summary(g, a));
  out.push('', '== Causes of drops ==');
  for (const [g, c] of Object.entries(causesAll)) out.push(`${g}: ${Object.entries(c).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join('; ')}`);
  out.push('', '== Drops by asked view and read orientation ==');
  for (const [g, c] of Object.entries(byOrient)) out.push(`${g}: ${Object.entries(c).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join('; ')}`);
  out.push('', '== Forgiving release layers (simulated on top of the app tracker) ==');
  for (const [name, gs] of Object.entries(layerAcc)) {
    out.push(name);
    for (const [g, a] of Object.entries(gs)) out.push(...summary(`  ${g}`, a));
  }
  out.push('', '== Compact table: layer | laptop drops/min, phone drops/min | release delay median/p90 ms laptop, phone | false-hold % laptop, phone | pins at last held frame: len err median palm lengths laptop, phone ==');
  const row = (a: GroupAcc) => ({ dpm: (a.drops.length * 60000) / a.holdMs, d50: q(a.relDelay, 0.5), d90: q(a.relDelay, 0.9), fh: (100 * a.falseHoldMs) / Math.max(1, a.openMs), le: q(a.relErrLast, 0.5) });
  const fmt = (name: string, l: GroupAcc, p: GroupAcc) => {
    const a = row(l);
    const b = row(p);
    return `${name} | ${a.dpm.toFixed(1)}, ${b.dpm.toFixed(1)} | ${f0(a.d50)}/${f0(a.d90)}, ${f0(b.d50)}/${f0(b.d90)} | ${a.fh.toFixed(1)}, ${b.fh.toFixed(1)} | ${f1(a.le)}, ${f1(b.le)}`;
  };
  out.push(fmt('app as shipped', appAcc.laptop!, appAcc.phone!));
  for (const [name, gs] of Object.entries(layerAcc)) out.push(fmt(name, gs.laptop!, gs.phone!));
  out.push('', '== Every drop (app as shipped) ==', ...dropList);
  const txt = out.join('\n');
  console.log(txt);
  writeFileSync(new URL('./qa2-releases.txt', import.meta.url), txt + '\n');
});
