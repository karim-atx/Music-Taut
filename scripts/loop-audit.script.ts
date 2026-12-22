/**
 * Responsiveness audit on recordings (Round 1.5): the gaps between processed
 * frames and what was happening around each slow one. A recording keeps, per
 * frame, its camera time, the detection time and the pose result when pose
 * ran, so a long gap can be put down to: a pose run on the frame before (the
 * worker ran pose after the hands, so the next camera frames were skipped);
 * a detection spike (MediaPipe re-running its palm detector when it follows
 * fewer hands than it looks for); or neither (the main thread or the camera).
 *
 *   npm run audit:loop
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { loadPinchTest } from '../tests/helpers/pinchReport';
import { PlayPipeline } from '../src/gestures/pipeline';
import { RenderPredictor } from '../src/tracking/renderPredict';
import { imageSize, palmCentre } from '../src/tracking/refind';

const q = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : NaN;
};
const f1 = (x: number) => x.toFixed(1);

it('loop audit', () => {
  const out: string[] = [];
  for (const device of ['laptop', 'phone'] as const) {
    const rec = loadPinchTest(device);
    const fr = rec.frames;
    const gaps: number[] = [];
    const det: number[] = [];
    const detPose: number[] = [];
    const afterPose: number[] = [];
    const afterNoPose: number[] = [];
    const detByHands = new Map<string, number[]>();
    let slow = 0;
    const causes = { pose: 0, spike: 0, refind: 0, other: 0 };
    for (let i = 1; i < fr.length; i++) {
      const a = fr[i - 1]!;
      const b = fr[i]!;
      const gap = b.t - a.t;
      gaps.push(gap);
      if (b.detectionMs !== undefined) {
        det.push(b.detectionMs);
        if (b.poses) detPose.push(b.detectionMs);
        const key = `${a.hands.length}→${b.hands.length}`;
        detByHands.set(key, [...(detByHands.get(key) ?? []), b.detectionMs]);
      }
      (a.poses ? afterPose : afterNoPose).push(gap);
      const median = 1000 / 14;
      if (gap > 2 * median) {
        slow++;
        if (a.poses) causes.pose++;
        else if ((b.detectionMs ?? 0) > 1.6 * q(det, 0.5)) causes.spike++;
        else if (a.hands.length !== b.hands.length) causes.refind++;
        else causes.other++;
      }
    }
    const n = fr.length;
    const secs = (fr[n - 1]!.t - fr[0]!.t) / 1000;
    out.push(`## ${device}: ${n} frames in ${f1(secs)} s = ${f1(n / secs)} processed fps; camera ${rec.source.width}×${rec.source.height}`);
    out.push(`  frame gap ms: median ${f1(q(gaps, 0.5))}, 90% ${f1(q(gaps, 0.9))}, 99% ${f1(q(gaps, 0.99))}, max ${f1(Math.max(...gaps))}`);
    out.push(`  detection ms (hands only, from the worker): median ${f1(q(det, 0.5))}, 90% ${f1(q(det, 0.9))}, 99% ${f1(q(det, 0.99))}, max ${f1(Math.max(...det))}`);
    out.push(`  frames with a pose run: ${fr.filter((f) => f.poses).length} (${f1((100 * fr.filter((f) => f.poses).length) / n)}%)`);
    out.push(`  gap to the next frame: after a pose run median ${f1(q(afterPose, 0.5))} ms (90% ${f1(q(afterPose, 0.9))}); otherwise ${f1(q(afterNoPose, 0.5))} ms (90% ${f1(q(afterNoPose, 0.9))})`);
    out.push(`  detection ms by hand count change (previous→this frame):`);
    for (const [k, v] of [...detByHands].sort()) if (v.length >= 5) out.push(`    ${k}: median ${f1(q(v, 0.5))}, 90% ${f1(q(v, 0.9))} (${v.length} frames)`);
    out.push(`  gaps over 2 frames (${slow}): after a pose run ${causes.pose}, detection spike ${causes.spike}, hand count changing ${causes.refind}, other ${causes.other}`);

    // Main-thread cost of one result: the whole play pipeline (tracking, pinches, strings, plucks) plus the drawing predictor.
    const aspect = rec.source.width / rec.source.height;
    const pipe = new PlayPipeline(() => rec.source);
    const pred = new RenderPredictor();
    const cost: number[] = [];
    for (const f of fr) {
      const c0 = performance.now();
      pipe.frame({ t: f.t, hands: f.hands, poses: f.poses ?? null, size: rec.source, mirrored: rec.source.mirrored, screen: { width: 1600, height: 1000, margin: 20 } });
      for (const h of pipe.tracked) if (h.status === 'tracked') pred.observe(h.id, h.hand, f.t);
      pred.keep(pipe.tracked.map((h) => h.id));
      for (let k = 1; k <= 4; k++) for (const h of pipe.tracked) pred.draw(h.id, h.hand, f.t + k * 16.7);
      cost.push(performance.now() - c0);
    }
    out.push(`  main thread per result (Node, this machine): median ${q(cost, 0.5).toFixed(2)} ms, 99% ${q(cost, 0.99).toFixed(2)}, max ${Math.max(...cost).toFixed(1)}`);

    // Time to find a lost hand again (before re-find crops): from the last frame MediaPipe returned a hand
    // to the next frame it returned a hand near the same place, in steps where the hand stays in view.
    const visible = new Set(['open', 'pinch', 'move', 'point', 'point-flick', 'swipe', 'release']);
    const refind: number[] = [];
    let notFound = 0;
    for (let i = 1; i < fr.length; i++) {
      const a = fr[i - 1]!;
      const b = fr[i]!;
      if (!b.label || !visible.has(b.label.kind) || b.label.far) continue;
      for (const h of a.hands) {
        const p = palmCentre(h, aspect);
        const size = imageSize(h, aspect);
        const near = (f: typeof b) => f.hands.some((g) => {
          const q2 = palmCentre(g, aspect);
          return Math.hypot(q2.x - p.x, q2.y - p.y) <= 3 * size;
        });
        if (near(b)) continue;
        // Lost on frame i: when is it back?
        let j = i + 1;
        while (j < fr.length && fr[j]!.t - a.t <= 2000 && !near(fr[j]!)) j++;
        if (j < fr.length && fr[j]!.t - a.t <= 2000) refind.push(fr[j]!.t - a.t);
        else notFound++;
      }
    }
    out.push(`  hand lost in view and found again (${refind.length}, plus ${notFound} not back within 2 s): median ${f1(q(refind, 0.5))} ms, 90% ${f1(q(refind, 0.9))}, max ${f1(Math.max(...refind))}`);
  }
  const text = out.join('\n');
  writeFileSync(new URL('./loop-audit.last.txt', import.meta.url), text + '\n');
  console.log(text);
});
