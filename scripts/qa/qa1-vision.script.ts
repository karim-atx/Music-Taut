/**
 * QA-1 (vision & devices), Round 1 review. Offline measurements on the
 * recordings, full-frame hands only (re-find, seed and zoom hands removed, as
 * in the `new` default which runs no crops). Sections:
 *   A. hand size in the frame vs tracking quality (close vs far);
 *   B. orientation: Angles / Pinch test steps with a known orientation vs
 *      handPose's reading; left/right label flips; mirrored-skeleton events;
 *   C. first detection: come-back steps, where a hand is first found, the
 *      second hand in two-hand steps, pose-visible wrists with no hand;
 *   D. latency: recorded loop timings; One Euro lag (baseline vs new) on
 *      real trajectories;
 *   E. slowdown over time (thermal) per recording.
 *   npx vitest run --config scripts/vitest.config.ts qa1-vision
 * Output: scripts/qa/qa1-vision.txt
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { HandPersistence, handSizePx } from '../../src/tracking/coasting';
import { PROFILES, applyProfile } from '../../src/tracking/profiles';
import { OneEuroFilter } from '../../src/tracking/oneEuro';
import { HandPoseTracker, imageTurn, palmNormal, type Facing } from '../../src/gestures/handPose';
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import type { HandFrame, LandmarkFrame } from '../../src/tracking/types';
import { loadFixture } from '../../tests/helpers/fixtures';

const out: string[] = [];
const log = (s = '') => out.push(s);
const q = (a: number[], p: number) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const pc = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : '-');
const f = (n: number, k = 0) => (Number.isFinite(n) ? n.toFixed(k) : '-');

const REAL = ['angles/laptop', 'angles/phone', 'pinch-test/laptop', 'pinch-test/laptop-2', 'pinch-test/phone', 'pinch-test/phone-2', 'quality/laptop-480-gpu', 'quality/phone-480-gpu'];
const CLIPS = ['recordings/close-up', 'recordings/still', 'recordings/flick', 'recordings/flick-fast', 'recordings/hand-leaves', 'recordings/stretch', 'recordings/fist-palm'];
const device = (n: string) => (n.includes('phone') ? 'phone' : 'laptop');

/** Full-frame hands only (no crop hands), with the camera size in force at each frame. */
function frames(rec: LandmarkRecording): { f: LandmarkFrame; hands: HandFrame[]; w: number; h: number }[] {
  let w = rec.source.width;
  let h = rec.source.height;
  return rec.frames.map((fr) => {
    if (fr.size) ({ width: w, height: h } = fr.size);
    return { f: fr, hands: fr.hands.filter((x) => !x.source), w, h };
  });
}

/** Normalised palm-triangle turn: sin of the angle between wrist→index-knuckle and wrist→pinky-knuckle in the image (+ / − = the two faces). */
function turnSin(hand: HandFrame, aspect: number): number {
  const l = hand.landmarks;
  const ax = (l[5]!.x - l[0]!.x) * aspect, ay = l[5]!.y - l[0]!.y;
  const bx = (l[17]!.x - l[0]!.x) * aspect, by = l[17]!.y - l[0]!.y;
  const d = Math.hypot(ax, ay) * Math.hypot(bx, by);
  return d > 0 ? imageTurn(hand, aspect) / d : 0;
}
function edgeState(hand: HandFrame): 'cut' | 'touch' | 'inside' {
  let cut = false, touch = false;
  for (const p of hand.landmarks) {
    if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) cut = true;
    else if (p.x < 0.02 || p.x > 0.98 || p.y < 0.02 || p.y > 0.98) touch = true;
  }
  return cut ? 'cut' : touch ? 'touch' : 'inside';
}
const WORLD_BONES: [number, number][] = [[0, 5], [0, 17], [5, 17], [5, 6], [6, 7], [7, 8], [9, 10], [10, 11], [11, 12], [13, 14], [14, 15], [15, 16], [17, 18], [18, 19], [19, 20], [1, 2], [2, 3], [3, 4]];
const d3 = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Runs the app's own hand persistence (`new` profile) and yields each tracked hand per frame with its raw detection. */
function tracked(rec: LandmarkRecording) {
  applyProfile(PROFILES.new);
  const fr = frames(rec);
  let size = { width: rec.source.width, height: rec.source.height };
  const hp = new HandPersistence({ imageSize: () => size });
  const rows: { i: number; t: number; id: number; raw: HandFrame; w: number; h: number; label: LandmarkFrame['label'] }[][] = [];
  fr.forEach((x, i) => {
    size = { width: x.w, height: x.h };
    const res = hp.update(x.hands, x.f.t, x.f.poses ?? null);
    rows.push(res.filter((r) => r.status === 'tracked' && x.hands.includes(r.raw)).map((r) => ({ i, t: x.f.t, id: r.id, raw: r.raw, w: x.w, h: x.h, label: x.f.label })));
  });
  return { fr, rows };
}

// ---------------------------------------------------------------- A. size
it('A. hand size vs tracking quality', () => {
  log('# A. Hand size in the frame vs tracking quality');
  log('size = larger side of the landmark box / shorter side of the image. Full-frame hands only, tracked by the app\'s HandPersistence (`new`).');
  log('lost next = the hand is not tracked on the next processed frame (and is not touching the edge); flip = MediaPipe left/right label differs from the previous frame of the same id;');
  log('wobble = median frame-to-frame relative change of 18 world-bone lengths; mirror = image palm-turn sign disagrees with the world palm normal while both are clear (|sin| > 0.3, |nz| > 0.3).');
  const BINS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 10];
  for (const dev of ['laptop', 'phone']) {
    const acc = BINS.slice(0, -1).map(() => ({ n: 0, lost: 0, lostN: 0, flip: 0, flipN: 0, wob: [] as number[], mirror: 0, mirrorN: 0, cut: 0, touch: 0, score: [] as number[] }));
    const dist: number[] = [];
    for (const name of [...REAL, ...CLIPS].filter((n) => device(n) === dev || (n.startsWith('recordings/') && dev === 'laptop'))) {
      const rec = loadFixture(name);
      const { rows } = tracked(rec);
      for (let i = 0; i < rows.length; i++) {
        for (const r of rows[i]!) {
          const s = handSizePx(r.raw, r.w, r.h) / Math.min(r.w, r.h);
          dist.push(s);
          const b = BINS.findIndex((v, k) => s >= v && s < BINS[k + 1]!);
          const a = acc[b]!;
          a.n++;
          a.score.push(r.raw.handedness.score);
          const e = edgeState(r.raw);
          if (e === 'cut') a.cut++;
          if (e === 'touch') a.touch++;
          const next = rows[i + 1];
          if (next && e === 'inside') {
            a.lostN++;
            if (!next.some((x) => x.id === r.id)) a.lost++;
          }
          const prev = rows[i - 1]?.find((x) => x.id === r.id);
          if (prev) {
            a.flipN++;
            if (prev.raw.handedness.label !== r.raw.handedness.label) a.flip++;
            const ch = WORLD_BONES.map(([u, v]) => {
              const l0 = d3(prev.raw.worldLandmarks[u]!, prev.raw.worldLandmarks[v]!);
              const l1 = d3(r.raw.worldLandmarks[u]!, r.raw.worldLandmarks[v]!);
              return l0 > 1e-4 ? Math.abs(l1 / l0 - 1) : 0;
            });
            a.wob.push(q(ch, 0.5));
          }
          const ts = turnSin(r.raw, r.w / r.h);
          const nz = palmNormal(r.raw)[2];
          if (Math.abs(ts) > 0.3 && Math.abs(nz) > 0.3) {
            a.mirrorN++;
            if (Math.sign(ts) !== Math.sign(nz)) a.mirror++;
          }
        }
      }
    }
    log(`\n## ${dev}: hand size distribution: p10 ${f(100 * q(dist, 0.1))}%, median ${f(100 * q(dist, 0.5))}%, p90 ${f(100 * q(dist, 0.9))}%, max ${f(100 * q(dist, 1))}% (${dist.length} hand-frames)`);
    log('size bin | hand-frames | cut off at edge | touching edge | lost next (inside) | label flips | handedness score median | bone wobble median | image/world mirror conflict');
    acc.forEach((a, k) => {
      if (!a.n) return;
      log(`${f(100 * BINS[k]!)}–${BINS[k + 1]! > 5 ? '∞' : f(100 * BINS[k + 1]!)}% | ${a.n} | ${pc(a.cut, a.n)} | ${pc(a.touch, a.n)} | ${pc(a.lost, a.lostN)} | ${pc(a.flip, a.flipN)} | ${f(q(a.score, 0.5), 3)} | ${f(100 * q(a.wob, 0.5), 2)}% | ${pc(a.mirror, a.mirrorN)} (${a.mirrorN})`);
    });
  }
  // Per recording: median size, and the close-up clip in detail.
  log('\n## Per recording: hand size median (p90), share of frames with a hand cut off at the edge');
  for (const name of [...REAL, ...CLIPS]) {
    const rec = loadFixture(name);
    const s: number[] = [];
    let cut = 0, n = 0;
    for (const x of frames(rec)) for (const h of x.hands) {
      s.push(handSizePx(h, x.w, x.h) / Math.min(x.w, x.h));
      n++;
      if (edgeState(h) === 'cut') cut++;
    }
    const empty = rec.frames.filter((fr) => fr.hands.every((h) => h.source)).length;
    log(`${name}: ${f(100 * q(s, 0.5))}% (${f(100 * q(s, 0.9))}%), cut ${pc(cut, n)}, frames with no full-frame hand ${pc(empty, rec.frames.length)}`);
  }
});

// ---------------------------------------------------------------- B. orientation
it('B. orientation and left/right', () => {
  log('\n# B. Orientation (palm / side / back) and left/right label');
  const EXPECT: Record<string, Facing | null> = { palm: 'palm', back: 'back', 'thumb-side': 'side', 'pinky-side': 'side', 'fingers-at-camera': null, 'tilt-up': null, 'tilt-down': null };
  for (const name of REAL.filter((n) => !n.startsWith('quality'))) {
    const rec = loadFixture(name);
    const { rows } = tracked(rec);
    const pose = new Map<number, HandPoseTracker>();
    const stepStart = new Map<number, number>();
    for (const s of rec.pinchTest?.steps ?? []) stepStart.set(s.step, s.startMs);
    const conf = new Map<string, Record<Facing, number>>();
    const labelBy = new Map<string, { Left: number; Right: number }>();
    let flips = 0, pairs = 0, strongFlip = 0, strongFlipWithLabel = 0, ids = new Set<number>();
    const prev = new Map<number, { ts: number; label: string; t: number; lab: number }>();
    let labelSignWrongPalm = 0, palmFrames = 0;
    let durMs = 0;
    for (const rowsAt of rows) for (const r of rowsAt) {
      ids.add(r.id);
      let pt = pose.get(r.id);
      if (!pt) pose.set(r.id, (pt = new HandPoseTracker()));
      const st = pt.update(r.raw, r.w / r.h);
      const ts = turnSin(r.raw, r.w / r.h);
      const p = prev.get(r.id);
      if (p && r.t - p.t <= 150) {
        pairs++;
        if (p.label !== r.raw.handedness.label) flips++;
        if (Math.abs(p.ts) > 0.5 && Math.abs(ts) > 0.5 && Math.sign(p.ts) !== Math.sign(ts)) {
          strongFlip++;
          if (p.label !== r.raw.handedness.label) strongFlipWithLabel++;
        }
      }
      prev.set(r.id, { ts, label: r.raw.handedness.label, t: r.t, lab: st.labelSign });
      const l = r.label;
      if (!l) continue;
      const start = stepStart.get(l.step) ?? 0;
      if (r.t - start < 600) continue; // still turning
      let expect: Facing | null | undefined;
      let key: string;
      if (l.kind === 'angle' && l.angle) {
        expect = EXPECT[l.angle];
        key = `angle ${l.angle}${l.finger ? ' +pinch' : ''}`;
      } else if (l.orientation && ['open', 'pinch', 'release'].includes(l.kind) && l.hand !== 'both' && rowsAt.length === 1) {
        expect = l.orientation;
        key = `${l.orientation} (${l.kind === 'pinch' ? 'pinch' : 'open'})`;
      } else continue;
      if (l.hand !== 'both' && rowsAt.length === 1) {
        const lb = labelBy.get(l.hand) ?? { Left: 0, Right: 0 };
        if (r.raw.handedness.label === 'Left') lb.Left++;
        else lb.Right++;
        labelBy.set(l.hand, lb);
      }
      const c = conf.get(key) ?? { palm: 0, side: 0, back: 0 };
      c[st.orientation]++;
      conf.set(key, c);
      // Palm-on steps: is the smoothed label sign the one this physical hand should have?
      if (expect === 'palm' && st.orientation !== 'side') {
        palmFrames++;
        if (st.orientation === 'back') labelSignWrongPalm++;
      }
    }
    durMs = rec.frames.at(-1)!.t - rec.frames[0]!.t;
    log(`\n## ${name}`);
    log(`label per asked hand (single-hand steps): ${[...labelBy].map(([k, v]) => `${k}: Left ${v.Left} / Right ${v.Right}`).join('; ')}`);
    log(`raw label flips between consecutive frames of one id: ${flips} of ${pairs} (${pc(flips, pairs)}), ${f(flips / (durMs / 60000), 1)}/min; ids ${ids.size}`);
    log(`strong palm-turn sign flips in one frame (|sin| > 0.5 both sides; a real turn passes through side-on): ${strongFlip} (${strongFlipWithLabel} with the label flipping in the same frame) = ${f(strongFlip / (durMs / 60000), 1)}/min`);
    log(`palm-on steps read as back (after 600 ms settle, side readings excluded): ${labelSignWrongPalm} of ${palmFrames} (${pc(labelSignWrongPalm, palmFrames)})`);
    log('step (expected) | palm | side | back | right');
    for (const [k, c] of [...conf].sort()) {
      const n = c.palm + c.side + c.back;
      const ang = k.replace(/^angle /, '').replace(/ \+pinch$/, '').replace(/ \((open|pinch)\)$/, '');
      const e = EXPECT[ang] !== undefined ? EXPECT[ang] : (ang as Facing);
      log(`${k} (${e ?? 'any'}) | ${pc(c.palm, n)} | ${pc(c.side, n)} | ${pc(c.back, n)} | ${e ? pc(c[e], n) : '-'}`);
    }
  }
});

// ---------------------------------------------------------------- C. first detection
it('C. first detection', () => {
  log('\n# C. Finding a hand: come-back steps, where hands are first found, the second hand, pose-visible wrists');
  for (const name of REAL) {
    const rec = loadFixture(name);
    const fr = frames(rec);
    log(`\n## ${name}`);
    // Come-back steps: first full-frame hand after the step starts, and the first hand after a gap of ≥ 300 ms with none.
    const cb = (rec.pinchTest?.steps ?? []).filter((s) => s.kind === 'come-back');
    for (const s of cb) {
      const inStep = fr.filter((x) => x.f.t >= s.startMs && x.f.t <= s.endMs);
      const firstEmpty = inStep.findIndex((x) => x.hands.length === 0);
      const back = firstEmpty >= 0 ? inStep.slice(firstEmpty).find((x) => x.hands.length > 0) : undefined;
      const backAll = back && s.hand === 'both' ? inStep.slice(inStep.indexOf(back)).find((x) => x.hands.length >= 2) : back;
      log(`come-back step ${s.step} (${s.hand}, ${((s.endMs - s.startMs) / 1000).toFixed(1)} s): hands gone at ${firstEmpty >= 0 ? f(inStep[firstEmpty]!.f.t - s.startMs) : '-'} ms, first back at ${back ? f(back.f.t - s.startMs) : 'never'} ms, all back at ${backAll ? f(backAll.f.t - s.startMs) : 'never'} ms; first found: size ${back ? f(100 * handSizePx(back.hands[0]!, back.w, back.h) / Math.min(back.w, back.h)) : '-'}%, ${back ? edgeState(back.hands[0]!) : '-'}`);
    }
    // Every appearance after ≥ 300 ms with no hand: how far inside the image the first detection is.
    const margins: number[] = [];
    let lastHandT = -Infinity, inside = 0, n = 0;
    for (const x of fr) {
      if (x.hands.length) {
        if (x.f.t - lastHandT >= 300 && lastHandT > -Infinity) {
          const h = x.hands[0]!;
          const xs = h.landmarks.map((p) => p.x), ys = h.landmarks.map((p) => p.y);
          const m = Math.min(Math.min(...xs), 1 - Math.max(...xs), Math.min(...ys), 1 - Math.max(...ys));
          const size = handSizePx(h, x.w, x.h) / Math.min(x.w, x.h);
          margins.push(m / size);
          n++;
          if (m / size > 0.5) inside++;
        }
        lastHandT = x.f.t;
      }
    }
    log(`appearances after ≥ 300 ms with no hand: ${n}; first found more than half a hand size inside the image: ${inside} (${pc(inside, n)}); margin in hand sizes median ${f(q(margins, 0.5), 2)}`);
    // Two-hand steps: share of frames with only one hand, and time from step start to two hands.
    const both = (rec.pinchTest?.steps ?? []).filter((s) => s.hand === 'both' && ['open', 'pinch', 'release', 'make', 'pluck', 'move'].includes(s.kind));
    let one = 0, tot = 0;
    const toTwo: number[] = [];
    for (const s of both) {
      const inStep = fr.filter((x) => x.f.t >= s.startMs + 600 && x.f.t <= s.endMs);
      for (const x of inStep) {
        tot++;
        if (x.hands.length === 1) one++;
      }
      const all = fr.filter((x) => x.f.t >= s.startMs && x.f.t <= s.endMs);
      if (all[0] && all[0].hands.length < 2) {
        const two = all.find((x) => x.hands.length >= 2);
        toTwo.push(two ? two.f.t - s.startMs : s.endMs - s.startMs);
      }
    }
    if (tot) log(`two-hand steps (after 600 ms): frames with only one hand ${pc(one, tot)} of ${tot}; steps starting with < 2 hands: ${toTwo.length}, time to 2 hands median ${f(q(toTwo, 0.5))} ms, max ${f(q(toTwo, 1))} ms`);
    // Pose-visible wrists with no hand near them.
    let poseFrames = 0, wristNoHand = 0;
    const waits: number[] = [];
    let waitingSince: number | null = null;
    for (const x of fr) {
      if (x.f.poses?.length) {
        poseFrames++;
        const ar = x.w / x.h;
        const missing = x.f.poses.some((p) => (p.hands ?? []).some((hh) => hh && hh.x > 0.05 && hh.x < 0.95 && hh.y > 0.05 && hh.y < 0.95 && !x.hands.some((h) => Math.hypot((h.landmarks[9]!.x - hh.x) * ar, h.landmarks[9]!.y - hh.y) < Math.max(0.15, 1.5 * hh.size))));
        if (missing) {
          wristNoHand++;
          waitingSince ??= x.f.t;
        }
      }
      if (waitingSince !== null && x.hands.length >= 1 && !x.f.poses) {
        // resolved on any later frame that has as many hands as pose hands visible would need; approximate: a new hand appears
      }
      if (waitingSince !== null && x.f.poses && !x.f.poses.some((p) => (p.hands ?? []).some((hh) => hh && hh.x > 0.05 && hh.x < 0.95 && hh.y > 0.05 && hh.y < 0.95 && !x.hands.some((h) => Math.hypot((h.landmarks[9]!.x - hh.x) * (x.w / x.h), h.landmarks[9]!.y - hh.y) < Math.max(0.15, 1.5 * hh.size))))) {
        waits.push(x.f.t - waitingSince);
        waitingSince = null;
      }
    }
    if (poseFrames) log(`pose results: ${poseFrames}; with a pose hand inside the image and no tracked hand near it: ${wristNoHand} (${pc(wristNoHand, poseFrames)}); episodes resolved ${waits.length}, duration median ${f(q(waits, 0.5))} ms, p90 ${f(q(waits, 0.9))} ms`);
  }
});

// ---------------------------------------------------------------- D. latency
it('D. latency', () => {
  log('\n# D. Latency');
  log('## Recorded loop timings (rVFC callback → result back on the main thread; worker time; processed interval)');
  for (const name of REAL) {
    const rec = loadFixture(name);
    const lag = rec.frames.filter((x) => x.loop).map((x) => x.loop!.lagMs);
    const gap = rec.frames.slice(1).map((x, i) => x.t - rec.frames[i]!.t);
    const withPose = rec.frames.filter((x) => x.poses && x.detectionMs !== undefined && x.hands.length >= 1).map((x) => x.detectionMs!);
    const noPose = rec.frames.filter((x) => !x.poses && x.detectionMs !== undefined && x.hands.length >= 1).map((x) => x.detectionMs!);
    log(`${name}: lag median ${f(q(lag, 0.5))} p90 ${f(q(lag, 0.9))} ms; processed interval median ${f(q(gap, 0.5))} mean ${f(mean(gap))} ms; detection (≥1 hand) on frames carrying a pose result ${f(q(withPose, 0.5))} ms (n=${withPose.length}) vs others ${f(q(noPose, 0.5))} ms`);
  }
  log('\n## One Euro display filter lag on real trajectories (raw full-frame landmarks, index tip and palm centre, x and y)');
  log('lag = time shift that best aligns the filtered path with the raw path, per moving segment (speed bins in hand sizes per second). Filters: baseline 2.5/20, new 1.5/5 (display), Round 1.5 0.3/12.');
  const P = { baseline: { minCutoff: 2.5, beta: 20, dCutoff: 1 }, new: { minCutoff: 1.5, beta: 5, dCutoff: 1 }, r15: { minCutoff: 0.3, beta: 12, dCutoff: 1 } };
  for (const dev of ['laptop', 'phone']) {
    const res: Record<string, Record<string, number[]>> = {};
    const errs: Record<string, Record<string, number[]>> = {};
    for (const name of REAL.filter((n) => device(n) === dev)) {
      const rec = loadFixture(name);
      const { rows } = tracked(rec);
      const byId = new Map<number, { t: number; pts: number[]; size: number }[]>();
      for (const rr of rows) for (const r of rr) {
        const l = r.raw.landmarks;
        const ar = r.w / r.h;
        const pc9 = { x: (l[0]!.x + l[5]!.x + l[17]!.x + l[9]!.x) / 4, y: (l[0]!.y + l[5]!.y + l[17]!.y + l[9]!.y) / 4 };
        const arr = byId.get(r.id) ?? [];
        arr.push({ t: r.t, pts: [l[8]!.x * ar, l[8]!.y, pc9.x * ar, pc9.y], size: handSizePx(r.raw, r.w, r.h) / r.h });
        byId.set(r.id, arr);
      }
      for (const seq of byId.values()) {
        if (seq.length < 10) continue;
        for (const [pname, prm] of Object.entries(P)) {
          const fl = [0, 1, 2, 3].map(() => new OneEuroFilter(() => prm));
          const filt = seq.map((s) => s.pts.map((v, k) => fl[k]!.filter(v, s.t)));
          // windows of 5 frames: speed of the palm centre, best shift 0..250 ms (raw linearly interpolated in time).
          for (let i = 4; i < seq.length; i++) {
            const a = seq[i - 4]!, b = seq[i]!;
            if (b.t - a.t > 500) continue;
            const v = Math.hypot(b.pts[2]! - a.pts[2]!, b.pts[3]! - a.pts[3]!) / ((b.t - a.t) / 1000) / Math.max(1e-3, b.size);
            const bin = v < 0.5 ? 'still <0.5' : v < 2 ? 'slow 0.5–2' : v < 5 ? 'medium 2–5' : 'fast >5';
            const rawAt = (t: number, k: number) => {
              let j = i;
              while (j > 0 && seq[j]!.t > t) j--;
              const s0 = seq[j]!, s1 = seq[Math.min(j + 1, seq.length - 1)]!;
              if (s1.t === s0.t) return s0.pts[k]!;
              const u = Math.max(0, Math.min(1, (t - s0.t) / (s1.t - s0.t)));
              return s0.pts[k]! + u * (s1.pts[k]! - s0.pts[k]!);
            };
            let best = 0, bestE = Infinity;
            for (let sh = 0; sh <= 250; sh += 5) {
              let e = 0;
              for (let m = i - 2; m <= i; m++) for (let k = 0; k < 4; k++) e += (filt[m]![k]! - rawAt(seq[m]!.t - sh, k)) ** 2;
              if (e < bestE) {
                bestE = e;
                best = sh;
              }
            }
            const err = mean([0, 1].map((k) => Math.hypot(filt[i]![2 * k]! - seq[i]!.pts[2 * k]!, filt[i]![2 * k + 1]! - seq[i]!.pts[2 * k + 1]!))) / Math.max(1e-3, b.size);
            ((res[pname] ??= {})[bin] ??= []).push(best);
            ((errs[pname] ??= {})[bin] ??= []).push(err);
          }
        }
      }
    }
    log(`\n### ${dev}`);
    log('filter | ' + ['still <0.5', 'slow 0.5–2', 'medium 2–5', 'fast >5'].map((b) => `${b}: lag ms median (n) · distance behind, hand sizes`).join(' | '));
    for (const pname of Object.keys(P)) {
      log(`${pname} | ` + ['still <0.5', 'slow 0.5–2', 'medium 2–5', 'fast >5'].map((b) => `${f(q(res[pname]?.[b] ?? [], 0.5))} (${res[pname]?.[b]?.length ?? 0}) · ${f(q(errs[pname]?.[b] ?? [], 0.5), 3)}`).join(' | '));
    }
  }
});

// ---------------------------------------------------------------- E. slowdown over time
it('E. slowdown over time', () => {
  log('\n# E. Detection time and processed rate over time (20 s buckets): detection median (ms) / processed fps / camera size');
  for (const name of [...REAL]) {
    const rec = loadFixture(name);
    let w = rec.source.width, h = rec.source.height;
    const buckets = new Map<number, { d: number[]; n: number; size: string; hands: number[] }>();
    for (const x of rec.frames) {
      if (x.size) ({ width: w, height: h } = x.size);
      const b = Math.floor(x.t / 20000);
      const e = buckets.get(b) ?? { d: [], n: 0, size: `${w}x${h}`, hands: [] };
      if (x.detectionMs !== undefined) e.d.push(x.detectionMs);
      e.hands.push(x.hands.length);
      e.n++;
      e.size = `${w}x${h}`;
      buckets.set(b, e);
    }
    log(`${name}: ` + [...buckets].map(([b, e]) => `${b * 20}s ${f(q(e.d, 0.5))}/${f(e.n / 20, 1)}/${e.size}/h${f(mean(e.hands), 1)}`).join('  '));
  }
  writeFileSync(new URL('./qa1-vision.txt', import.meta.url), out.join('\n') + '\n');
});
