/**
 * QA-2 (round 1): the shipped pinch classifier against a simple index-pinch
 * distance rule (hysteresis, the app's own temporal rules) and the same rule
 * with online self-calibration, on every labelled recording. Offline only:
 * no app code changes.
 *
 * Run: npx vitest run --config scripts/vitest.config.ts qa2-detectors
 * Output: scripts/qa/qa2-detectors.txt
 *
 * Protocol:
 * - Distance rule thresholds are tuned on one device's pinch tests (both
 *   files) and tested on the other device's pinch tests and Angles test
 *   (cross-device). Objective on the tuning device: mean index recall over
 *   palm, side and back minus 10 points per false pinch per minute.
 * - The shipped classifier was trained on pinch-test/laptop and
 *   pinch-test/phone (pinchModel.json "about"), so only laptop-2, phone-2
 *   and the Angles tests are held out for it. Both are marked.
 * - Metrics come from tests/helpers/pinchEval.ts (the app's own evaluation):
 *   recall = share of hold time from contact + 150 ms where some hand holds
 *   the asked finger; false pinches = onsets in open/move/point/flick/swipe
 *   steps per minute; delay = contact to detection, median.
 */
import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { PinchTracker, isFist } from '../../src/gestures/pinch';
import { HandPoseTracker, d2 } from '../../src/gestures/handPose';
import { segDist2 } from '../../src/gestures/pinchScore';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { LM, type HandFrame } from '../../src/tracking/types';
import type { Finger } from '../../src/model/instruments';
import type { HandStatus } from '../../src/tracking/coasting';
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import { loadFixture } from '../../tests/helpers/fixtures';
import { activeHand, contactTimesOf, evaluate, replay, summarise, type Detector, type DetectorState, type EvalResult } from '../../tests/helpers/pinchEval';

type Variant = 'img' | 'world' | 'min' | 'seg';
const VARIANTS: Variant[] = ['img', 'world', 'min', 'seg'];
const TIPI = LM.INDEX_TIP;

/** Thumb–index distance in hand sizes. */
function distance(hand: HandFrame, pose: { size: number; scale: number }, aspect: number, v: Variant): number {
  const l = hand.landmarks;
  const w = hand.worldLandmarks;
  const img = d2(l[LM.THUMB_TIP]!, l[TIPI]!, aspect) / pose.scale / pose.size;
  const world = Math.hypot(w[LM.THUMB_TIP]!.x - w[TIPI]!.x, w[LM.THUMB_TIP]!.y - w[TIPI]!.y, w[LM.THUMB_TIP]!.z - w[TIPI]!.z) / pose.size;
  if (v === 'img') return img;
  if (v === 'world') return world;
  if (v === 'min') return Math.min(img, world);
  return segDist2(l[LM.THUMB_TIP]!, l[TIPI - 1]!, l[TIPI]!, aspect) / pose.scale / pose.size;
}

interface DistCfg {
  v: Variant;
  on: number;
  off: number;
  stableFrames: number;
  stableMs: number;
  releaseMs: number;
  fast: number;
  /** Online self-calibration. */
  selfCal: null | { k: number; lo: number; hi: number; minTouches: number; minOpen: number; openQ: number; openMax: number; guarded?: boolean };
}

interface HandDist {
  pose: HandPoseTracker;
  finger: Finger | null;
  serial: number;
  pend: { since: number; frames: number } | null;
  lowSince: number | null;
  lastPalm: { x: number; y: number; t: number } | null;
  holdDs: number[];
  holdStart: number;
}

/** Index-only distance rule with hysteresis and the app's temporal rules (start: 2 frames and 100 ms; release: 80 ms; no start while fast or a fist). */
class DistDetector implements Detector {
  hands = new Map<number, HandDist>();
  on: number;
  off: number;
  touches: number[] = [];
  open: number[] = [];
  /** Threshold trajectory (self-calibration). */
  onSeen: number[] = [];
  constructor(readonly cfg: DistCfg) {
    this.on = cfg.on;
    this.off = cfg.off;
  }
  update(hands: readonly { id: number; hand: HandFrame; contact?: HandFrame; status: HandStatus }[], t: number, aspect: number): Map<number, DetectorState> {
    const out = new Map<number, DetectorState>();
    const seen = new Set<number>();
    for (const h of hands) {
      seen.add(h.id);
      let s = this.hands.get(h.id);
      if (!s) this.hands.set(h.id, (s = { pose: new HandPoseTracker(), finger: null, serial: 0, pend: null, lowSince: null, lastPalm: null, holdDs: [], holdStart: 0 }));
      if (h.status === 'tracked') this.step(s, h.contact ?? h.hand, t, aspect);
      out.set(h.id, { finger: s.finger, serial: s.serial });
    }
    for (const id of [...this.hands.keys()]) if (!seen.has(id)) this.hands.delete(id);
    return out;
  }
  private step(s: HandDist, hand: HandFrame, t: number, aspect: number) {
    const pose = s.pose.update(hand, aspect);
    if (!(pose.size > 0) || !(pose.scale > 0)) return;
    const d = distance(hand, pose, aspect, this.cfg.v);
    // Speed (as pinch.ts): palm centre, hand sizes per second.
    const l = hand.landmarks;
    const ids: number[] = [LM.WRIST, LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP];
    const c = { x: ids.reduce((a, i) => a + l[i]!.x, 0) / 5, y: ids.reduce((a, i) => a + l[i]!.y, 0) / 5, z: 0 };
    const lp = s.lastPalm;
    const speed = lp && t > lp.t && t - lp.t <= 250 ? d2(c, { x: lp.x, y: lp.y, z: 0 }, aspect) / (pose.scale * pose.size) / ((t - lp.t) / 1000) : 0;
    s.lastPalm = { x: c.x, y: c.y, t };
    const fist = isFist(hand);
    if (s.finger) {
      s.holdDs.push(d);
      if (d >= this.off || fist) {
        s.lowSince ??= t;
        if (t - s.lowSince >= this.cfg.releaseMs) this.endPinch(s, t);
      } else s.lowSince = null;
      return;
    }
    // Self-calibration: learn the "open" level from still, clearly open frames.
    const sc = this.cfg.selfCal;
    if (sc && speed < 1 && d > this.off && d < sc.openMax) {
      this.open.push(d);
      if (this.open.length > 400) this.open.shift();
    }
    const clear = d <= this.on && !fist && speed <= this.cfg.fast;
    if (!clear) s.pend = null;
    else if (!s.pend) s.pend = { since: t, frames: 1 };
    else if (++s.pend.frames >= this.cfg.stableFrames && t - s.pend.since >= this.cfg.stableMs) {
      s.finger = 'index';
      s.serial++;
      s.pend = null;
      s.lowSince = null;
      s.holdDs = [d];
      s.holdStart = t;
    }
  }
  private endPinch(s: HandDist, t: number) {
    const sc = this.cfg.selfCal;
    if (sc && t - s.holdStart >= 300 && s.holdDs.length >= 3) {
      const sorted = [...s.holdDs].sort((a, b) => a - b);
      this.touches.push(sorted[Math.floor(sorted.length / 2)]!);
      if (this.touches.length > 12) this.touches.shift();
      this.recalibrate();
    }
    s.finger = null;
    s.lowSince = null;
    s.holdDs = [];
  }
  private recalibrate() {
    const sc = this.cfg.selfCal!;
    if (this.touches.length < sc.minTouches || this.open.length < sc.minOpen) return;
    const T = [...this.touches].sort((a, b) => a - b)[Math.floor(this.touches.length / 2)]!;
    const O = [...this.open].sort((a, b) => a - b)[Math.floor(this.open.length * sc.openQ)]!;
    if (!(O > T)) return;
    const ratio = this.cfg.off / this.cfg.on;
    // Guarded: follow this player's touching level (1.6× its median), never above 0.6× their near-open level (p10 of still, open frames).
    const target = sc.guarded ? Math.min(1.6 * T, 0.6 * O) : T + sc.k * (O - T);
    const on = Math.min(this.cfg.on * sc.hi, Math.max(this.cfg.on * sc.lo, target));
    this.on = on;
    this.off = on * ratio;
    this.onSeen.push(on);
  }
}

/** Classifier OR distance rule: either may start a pinch (index); held while either holds. */
class OrDetector implements Detector {
  private a = new PinchTracker();
  private serial = new Map<number, { finger: Finger | null; serial: number }>();
  constructor(private b: DistDetector) {}
  update(hands: Parameters<Detector['update']>[0], t: number, aspect: number) {
    const ra = this.a.update(hands, t, aspect);
    const rb = this.b.update(hands, t, aspect);
    const out = new Map<number, DetectorState>();
    for (const h of hands) {
      const fa = ra.get(h.id)?.finger ?? null;
      const fb = rb.get(h.id)?.finger ?? null;
      const prev = this.serial.get(h.id) ?? { finger: null, serial: 0 };
      const f = prev.finger && (fa === prev.finger || fb === prev.finger) ? prev.finger : (fa ?? fb);
      const s = { finger: f, serial: prev.serial + (f && f !== prev.finger ? 1 : 0) };
      this.serial.set(h.id, s);
      const pointing = ra.get(h.id)?.pointing;
      out.set(h.id, { finger: s.finger, serial: s.serial, ...(pointing !== undefined ? { pointing } : {}) });
    }
    return out;
  }
}

/**
 * Distance rule gated by the classifier: a pinch starts only when the distance rule would start it AND the classifier
 * gives some finger at least `gate` ("some contact"), with the distance rule's own stability; held and released by
 * the distance rule alone.
 */
class GateDetector implements Detector {
  private a = new PinchTracker();
  private state = new Map<number, { finger: Finger | null; serial: number; pend: { since: number; n: number } | null; lowSince: number | null; pose: HandPoseTracker }>();
  constructor(private cfg: DistCfg, private gate: number) {}
  update(hands: Parameters<Detector['update']>[0], t: number, aspect: number) {
    const ra = this.a.update(hands, t, aspect);
    const out = new Map<number, DetectorState>();
    for (const h of hands) {
      let s = this.state.get(h.id);
      if (!s) this.state.set(h.id, (s = { finger: null, serial: 0, pend: null, lowSince: null, pose: new HandPoseTracker() }));
      const st = ra.get(h.id) as unknown as { scores: Record<Finger, number>; speed: number } | undefined;
      if (h.status === 'tracked' && st) {
        const hand = h.contact ?? h.hand;
        const pose = s.pose.update(hand, aspect);
        if (pose.size > 0 && pose.scale > 0) {
          const d = distance(hand, pose, aspect, this.cfg.v);
          const fist = isFist(hand);
          if (s.finger) {
            if (d >= this.cfg.off || fist) {
              s.lowSince ??= t;
              if (t - s.lowSince >= this.cfg.releaseMs) s.finger = null;
            } else s.lowSince = null;
          } else {
            const some = st.scores.index + st.scores.middle + st.scores.ring + st.scores.pinky;
            const clear = d <= this.cfg.on && some >= this.gate && !fist && st.speed <= this.cfg.fast;
            if (!clear) s.pend = null;
            else if (!s.pend) s.pend = { since: t, n: 1 };
            else if (++s.pend.n >= this.cfg.stableFrames && t - s.pend.since >= this.cfg.stableMs) {
              s.finger = 'index';
              s.serial++;
              s.pend = null;
              s.lowSince = null;
            }
          }
        }
      }
      out.set(h.id, { finger: s.finger, serial: s.serial });
    }
    for (const id of [...this.state.keys()]) if (!hands.some((h) => h.id === id)) this.state.delete(id);
    return out;
  }
}

const DEVICES = { laptop: ['pinch-test/laptop', 'pinch-test/laptop-2'], phone: ['pinch-test/phone', 'pinch-test/phone-2'] } as const;
const HELD_OUT_FOR_MODEL = new Set(['pinch-test/laptop-2', 'pinch-test/phone-2', 'angles/laptop', 'angles/phone']);
const recs = new Map<string, LandmarkRecording>();
const rec = (n: string) => recs.get(n) ?? (recs.set(n, loadFixture(n)), recs.get(n)!);

const base: Omit<DistCfg, 'v' | 'on' | 'off'> = { stableFrames: 2, stableMs: 100, releaseMs: 80, fast: 2.5, selfCal: null };

interface Agg {
  cells: Record<string, { ms: number; correctMs: number; wrongMs: number; delays: number[]; missed: number; steps: number }>;
  falseMs: number;
  falseOnsets: number;
}
function aggregate(results: EvalResult[]): Agg {
  const a: Agg = { cells: {}, falseMs: 0, falseOnsets: 0 };
  for (const r of results) {
    for (const [k, c] of Object.entries(r.cells)) {
      const m = (a.cells[k] ??= { ms: 0, correctMs: 0, wrongMs: 0, delays: [], missed: 0, steps: 0 });
      m.ms += c.ms;
      m.correctMs += c.correctMs;
      m.wrongMs += c.wrongMs;
      m.delays.push(...c.delays);
      m.missed += c.missed;
      m.steps += c.steps;
    }
    for (const v of Object.values(r.falses)) {
      a.falseMs += v.ms;
      a.falseOnsets += v.onsets;
    }
  }
  return a;
}
const pct = (a: number, b: number) => (b > 0 ? (100 * a) / b : NaN);
const med = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)]! : NaN);
const fp = (x: number) => (Number.isFinite(x) ? x.toFixed(0).padStart(3) : '  –');
const falsePerMin = (a: Agg) => (a.falseMs > 0 ? (a.falseOnsets * 60000) / a.falseMs : NaN);
function cellLine(a: Agg, finger: Finger, anyFinger = false): string {
  return (['palm', 'side', 'back', 'far'] as const)
    .map((o) => {
      const c = a.cells[`${finger}|${o}`];
      if (!c) return `${o} –`;
      const rec = anyFinger ? pct(c.correctMs + c.wrongMs, c.ms) : pct(c.correctMs, c.ms);
      return `${o} ${fp(rec)}%${anyFinger ? '' : `/w${fp(pct(c.wrongMs, c.ms))}`} d${fp(med(c.delays))} miss ${c.missed}/${c.steps}`;
    })
    .join(' | ');
}
const indexScore = (a: Agg) => {
  const rs = (['palm', 'side', 'back'] as const).map((o) => {
    const c = a.cells[`index|${o}`];
    return c ? pct(c.correctMs, c.ms) : 0;
  });
  return rs.reduce((x, y) => x + y, 0) / rs.length - 10 * falsePerMin(a);
};

/** Index pinch held share per angle in the Angles test, and false holds with an open hand. */
function anglesHeld(name: string, mk: () => Detector): string {
  const r = rec(name);
  const steps = r.pinchTest?.steps ?? [];
  const frames = replay(r, mk());
  const acc = new Map<string, { n: number; held: number }>();
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]!;
    const l = f.label;
    if (!l || l.kind !== 'angle' || !l.angle) continue;
    const st = steps.find((s) => s.step === l.step);
    if (!st || f.t < st.startMs + 600) continue;
    const key = `${l.finger ? 'pinch' : 'open'}`;
    const a = acc.get(key) ?? { n: 0, held: 0 };
    acc.set(key, a);
    a.n++;
    const held = [...f.states.values()].some((s) => (l.finger ? s.finger === 'index' : s.finger !== null));
    if (held) a.held++;
  }
  const p = acc.get('pinch');
  const o = acc.get('open');
  return `index pinch held ${p ? fp(pct(p.held, p.n)) : '–'}% of pinch-angle frames; any pinch held ${o ? fp(pct(o.held, o.n)) : '–'}% of open-hand angle frames`;
}

/** Distance distributions: index pinch-hold frames vs open-hand frames (active hand), per orientation. */
function distributions(name: string): string[] {
  const r = rec(name);
  const aspect = r.source.width / r.source.height;
  const frames = replay(r, new PinchTracker());
  const contact = contactTimesOf(r, frames as unknown as EvalResult['frames']);
  const poses = new Map<number, HandPoseTracker>();
  const pinchD: Record<string, Record<Variant, number[]>> = {};
  const openD: Record<string, Record<Variant, number[]>> = {};
  const steps = r.pinchTest?.steps ?? [];
  for (const f of frames) {
    const act = activeHand(f.hands);
    for (const h of f.hands) {
      let p = poses.get(h.id);
      if (!p) poses.set(h.id, (p = new HandPoseTracker()));
      const pose = p.update(h.contact, aspect);
      const l = f.label;
      if (h !== act || h.status !== 'tracked' || !l || !l.orientation || !(pose.size > 0)) continue;
      const st = steps.find((s) => s.step === l.step);
      if (!st) continue;
      let bucket: Record<string, Record<Variant, number[]>> | null = null;
      if (l.kind === 'pinch' && l.finger === 'index' && contact.has(l.step) && f.t >= contact.get(l.step)! + 150 && f.t <= st.endMs - 200) bucket = pinchD;
      else if (l.kind === 'open' && f.t >= st.startMs + 300 && f.t <= st.endMs - 300) bucket = openD;
      if (!bucket) continue;
      const o = l.far ? 'far' : l.orientation;
      const b = (bucket[o] ??= { img: [], world: [], min: [], seg: [] });
      for (const v of VARIANTS) b[v].push(distance(h.contact, pose, aspect, v));
    }
  }
  const q = (xs: number[], p: number) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!.toFixed(2) : '–');
  const out: string[] = [];
  for (const o of ['palm', 'side', 'back']) {
    const p = pinchD[o];
    const op = openD[o];
    out.push(
      `  ${name} ${o}: ` +
        VARIANTS.map((v) => `${v} pinch p50 ${q(p?.[v] ?? [], 0.5)} p90 ${q(p?.[v] ?? [], 0.9)} · open p5 ${q(op?.[v] ?? [], 0.05)} p50 ${q(op?.[v] ?? [], 0.5)}`).join(' || '),
    );
  }
  return out;
}

it('qa2 detectors', () => {
  applyProfile(PROFILES.new);
  const out: string[] = ['QA-2 classifier vs distance rule. Generated by scripts/qa/qa2-detectors.script.ts', ''];

  out.push('== Thumb–index distance (hand sizes), active hand: index "pinch and hold" frames vs "open hand" frames ==');
  for (const n of [...DEVICES.laptop, ...DEVICES.phone]) out.push(...distributions(n));

  // 1. Classifier, per finger, per recording.
  out.push('', '== Shipped classifier, per recording (recall%/wrong% · delay ms median · missed/steps); "*" = training data of the shipped model ==');
  const clsAgg: Record<string, Agg> = {};
  for (const [dev, names] of Object.entries(DEVICES)) {
    const res: EvalResult[] = [];
    for (const n of names) {
      const r = evaluate(rec(n), new PinchTracker());
      res.push(r);
      const a = aggregate([r]);
      out.push(`${n}${HELD_OUT_FOR_MODEL.has(n) ? '' : ' *'}: false pinches ${falsePerMin(a).toFixed(2)}/min`);
      for (const f of ['index', 'middle', 'ring', 'pinky'] as Finger[]) out.push(`  ${f.padEnd(6)} ${cellLine(a, f)}`);
      out.push(`  index, any finger counts (picker mode): ${cellLine(a, 'index', true)}`);
      if (HELD_OUT_FOR_MODEL.has(n)) clsAgg[`${dev} held-out`] = a;
    }
    clsAgg[dev] = aggregate(res);
  }

  // 2. Distance rule: tune on one device, test on the other.
  out.push('', '== Distance rule (index only), tuned per variant on one device, tested on the other ==');
  const ons = [0.1, 0.125, 0.15, 0.175, 0.2, 0.225, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6];
  const ratios = [1.3, 1.6, 2.0];
  const chosen: Record<string, DistCfg> = {};
  for (const [tuneDev, testDev] of [['laptop', 'phone'], ['phone', 'laptop']] as const) {
    for (const v of VARIANTS) {
      let best: { cfg: DistCfg; score: number; a: Agg } | null = null;
      for (const on of ons)
        for (const ratio of ratios) {
          const cfg: DistCfg = { ...base, v, on, off: on * ratio };
          const a = aggregate(DEVICES[tuneDev].map((n) => evaluate(rec(n), new DistDetector(cfg))));
          const score = indexScore(a);
          if (!best || score > best.score) best = { cfg, score, a };
        }
      chosen[`${tuneDev}:${v}`] = best!.cfg;
      const test = aggregate(DEVICES[testDev].map((n) => evaluate(rec(n), new DistDetector(best!.cfg))));
      out.push(`${v.padEnd(5)} tuned on ${tuneDev}: on ${best!.cfg.on} off ${best!.cfg.off.toFixed(3)}`);
      out.push(`   on ${tuneDev} (tuning): ${cellLine(best!.a, 'index')} · false ${falsePerMin(best!.a).toFixed(2)}/min`);
      out.push(`   on ${testDev} (test):   ${cellLine(test, 'index')} · false ${falsePerMin(test).toFixed(2)}/min`);
    }
  }
  // Oracle: tuned on the test device itself (upper bound for self-calibration).
  out.push('', '== Same-device tuning (upper bound) ==');
  for (const dev of ['laptop', 'phone'] as const)
    for (const v of ['img', 'seg'] as Variant[]) {
      const c = chosen[`${dev}:${v}`]!;
      const a = aggregate(DEVICES[dev].map((n) => evaluate(rec(n), new DistDetector(c))));
      out.push(`${v} on ${dev} tuned on ${dev} (on ${c.on}): ${cellLine(a, 'index')} · false ${falsePerMin(a).toFixed(2)}/min`);
    }

  // 3. Self-calibration from the other device's thresholds.
  out.push('', '== Self-calibrating distance rule (starts from the other device\'s thresholds, learns while playing) ==');
  const selfCal = { k: 0.4, lo: 0.8, hi: 1.25, minTouches: 3, minOpen: 50, openQ: 0.1, openMax: 2 };
  for (const [tuneDev, testDev] of [['laptop', 'phone'], ['phone', 'laptop']] as const)
    for (const v of ['img', 'seg', 'min'] as Variant[]) {
      const c = chosen[`${tuneDev}:${v}`]!;
      for (const [label, scfg] of [
        ['safe limits (0.8–1.25× start)', selfCal],
        ['no limits', { ...selfCal, lo: 0.2, hi: 5 }],
        ['guarded target (min(1.6×touch, 0.6×open p10)), limits 0.8–1.25×', { ...selfCal, guarded: true }],
        ['guarded target, no limits', { ...selfCal, guarded: true, lo: 0.2, hi: 5 }],
      ] as const) {
        const dets: DistDetector[] = [];
        const a = aggregate(
          DEVICES[testDev].map((n) => {
            const d = new DistDetector({ ...c, selfCal: scfg });
            dets.push(d);
            return evaluate(rec(n), d);
          }),
        );
        const traj = dets.map((d) => (d.onSeen.length ? `${d.onSeen[0]!.toFixed(3)}→${d.onSeen.at(-1)!.toFixed(3)} (min ${Math.min(...d.onSeen).toFixed(3)}, max ${Math.max(...d.onSeen).toFixed(3)}, ${d.onSeen.length} updates)` : 'no update')).join('; ');
        out.push(`${v} ${tuneDev}→${testDev}, ${label}: ${cellLine(a, 'index')} · false ${falsePerMin(a).toFixed(2)}/min · on: ${traj}`);
      }
    }

  // 4. Combination.
  out.push('', '== Classifier OR distance rule (img, tuned on the other device) ==');
  for (const [tuneDev, testDev] of [['laptop', 'phone'], ['phone', 'laptop']] as const) {
    const c = chosen[`${tuneDev}:img`]!;
    for (const n of DEVICES[testDev]) {
      const a = aggregate([evaluate(rec(n), new OrDetector(new DistDetector(c)))]);
      out.push(`${n}${HELD_OUT_FOR_MODEL.has(n) ? '' : ' *'}: index ${cellLine(a, 'index')} · false ${falsePerMin(a).toFixed(2)}/min`);
    }
  }

  // 4b. Gate: distance rule AND classifier "some contact".
  out.push('', '== Distance rule (img, tuned on the other device) gated by the classifier (some finger ≥ gate) ==');
  for (const gate of [0.2, 0.3, 0.4])
    for (const [tuneDev, testDev] of [['laptop', 'phone'], ['phone', 'laptop']] as const) {
      const c = chosen[`${tuneDev}:img`]!;
      const a = aggregate(DEVICES[testDev].map((n) => evaluate(rec(n), new GateDetector(c, gate))));
      out.push(`gate ${gate} ${testDev}: ${cellLine(a, 'index')} · false ${falsePerMin(a).toFixed(2)}/min · angles: ${anglesHeld(`angles/${testDev}`, () => new GateDetector(c, gate))}`);
    }

  // 5. Summary table rows (index only).
  out.push('', '== Summary: index, per device (test data for the distance rules; classifier rows note training data) ==');
  for (const dev of ['laptop', 'phone'] as const) {
    const other = dev === 'laptop' ? 'phone' : 'laptop';
    out.push(`${dev} classifier, all files (one is training data): ${cellLine(clsAgg[dev]!, 'index')} · false ${falsePerMin(clsAgg[dev]!).toFixed(2)}/min`);
    out.push(`${dev} classifier, held-out file only: ${cellLine(clsAgg[`${dev} held-out`]!, 'index')} · false ${falsePerMin(clsAgg[`${dev} held-out`]!).toFixed(2)}/min`);
    for (const v of VARIANTS) {
      const a = aggregate(DEVICES[dev].map((n) => evaluate(rec(n), new DistDetector(chosen[`${other}:${v}`]!))));
      out.push(`${dev} distance ${v} (tuned on ${other}): ${cellLine(a, 'index')} · false ${falsePerMin(a).toFixed(2)}/min`);
    }
  }

  // 5b. Where the false pinches come from (step kind; onsets / minutes).
  out.push('', '== False pinch onsets by step kind (all hands), onsets (per min) ==');
  for (const dev of ['laptop', 'phone'] as const) {
    const other = dev === 'laptop' ? 'phone' : 'laptop';
    for (const [label, mk] of [
      ['classifier', () => new PinchTracker() as Detector],
      [`img ${chosen[`${other}:img`]!.on}/${chosen[`${other}:img`]!.off.toFixed(2)}`, () => new DistDetector(chosen[`${other}:img`]!) as Detector],
    ] as const) {
      const parts: string[] = [];
      for (const n of DEVICES[dev]) {
        const r = evaluate(rec(n), mk());
        parts.push(`${n}: ` + Object.entries(r.falses).map(([k, v]) => `${k} ${v.onsets} (${v.ms > 0 ? ((v.onsets * 60000) / v.ms).toFixed(1) : '–'})`).join(', '));
      }
      out.push(`${label}: ${parts.join(' | ')}`);
    }
  }

  // 6. Angles test (held out for everything).
  out.push('', '== Angles test (held out for every detector) ==');
  for (const dev of ['laptop', 'phone'] as const) {
    const other = dev === 'laptop' ? 'phone' : 'laptop';
    out.push(`angles/${dev} classifier: ${anglesHeld(`angles/${dev}`, () => new PinchTracker())}`);
    for (const v of VARIANTS) out.push(`angles/${dev} distance ${v} (tuned on ${other}): ${anglesHeld(`angles/${dev}`, () => new DistDetector(chosen[`${other}:${v}`]!))}`);
    out.push(`angles/${dev} classifier OR img: ${anglesHeld(`angles/${dev}`, () => new OrDetector(new DistDetector(chosen[`${other}:img`]!)))}`);
  }
  void summarise;
  const txt = out.join('\n');
  console.log(txt);
  writeFileSync(new URL('./qa2-detectors.txt', import.meta.url), txt + '\n');
});
