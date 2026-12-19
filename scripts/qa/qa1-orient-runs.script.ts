/**
 * QA-1: on single-hand palm/back steps, how often MediaPipe's skeleton is
 * mirrored (its geometry says the other face of the asked hand), as runs per
 * step, by hand size and handedness score. Ground truth for the face comes from
 * the step; the hand from the step's `hand` (right/left), using the mapping
 * measured on pinch-test/laptop (palm: Left +, Right −; back: Left −, Right +).
 * Output: qa1-orient-runs.txt
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { imageTurn } from '../../src/gestures/handPose';
import { handSizePx } from '../../src/tracking/coasting';
import { loadFixture } from '../../tests/helpers/fixtures';

const q = (a: number[], p: number) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))]! : NaN);

it('orient runs', () => {
  const out: string[] = [];
  for (const name of ['pinch-test/laptop', 'pinch-test/laptop-2', 'angles/laptop', 'pinch-test/phone', 'pinch-test/phone-2', 'angles/phone']) {
    const rec = loadFixture(name);
    let w = rec.source.width, h = rec.source.height;
    // kinds: ok = label right & geometry right; silhouette = label wrong, geometry = other face of the labelled hand (same outline);
    // mirrored = label right, geometry the other face; both = label wrong & geometry right for the wrong label.
    const cnt = { ok: 0, silhouette: 0, mirrored: 0, other: 0 };
    const size: Record<string, number[]> = { ok: [], silhouette: [], mirrored: [], other: [] };
    const score: Record<string, number[]> = { ok: [], silhouette: [], mirrored: [], other: [] };
    const runs: number[] = [];
    let run = 0, lastStep = -1, stepsWithMirror = new Set<number>(), steps = new Set<number>();
    for (const fr of rec.frames) {
      if (fr.size) ({ width: w, height: h } = fr.size);
      const l = fr.label;
      const face = !l || l.hand === 'both' ? null : l.kind === 'angle' ? (l.angle === 'palm' ? 'palm' : l.angle === 'back' ? 'back' : null) : ['open', 'pinch', 'release'].includes(l.kind) ? l.orientation : null;
      const hs = fr.hands.filter((x) => !x.source);
      if (!face || face === 'side' || hs.length !== 1 || !l) {
        if (run) runs.push(run);
        run = 0;
        continue;
      }
      const hand = hs[0]!;
      const isLeft = l.hand === 'left';
      const labelLeft = hand.handedness.label === 'Left';
      const turnPos = imageTurn(hand, w / h) > 0;
      // expected turn sign for (hand, face): palm Left +, palm Right −, back Left −, back Right +
      const exp = (left: boolean, f: string) => (f === 'palm' ? left : !left);
      const labelOk = labelLeft === isLeft;
      const geomOk = turnPos === exp(isLeft, face);
      const k = labelOk && geomOk ? 'ok' : !labelOk && turnPos === exp(labelLeft, face === 'palm' ? 'back' : 'palm') ? 'silhouette' : labelOk && !geomOk ? 'mirrored' : 'other';
      cnt[k]++;
      size[k]!.push(handSizePx(hand, w, h) / Math.min(w, h));
      score[k]!.push(hand.handedness.score);
      steps.add(l.step);
      if (k === 'mirrored') {
        stepsWithMirror.add(l.step);
        if (lastStep !== l.step && run) {
          runs.push(run);
          run = 0;
        }
        run++;
      } else if (run) {
        runs.push(run);
        run = 0;
      }
      lastStep = l.step;
    }
    const n = cnt.ok + cnt.silhouette + cnt.mirrored + cnt.other;
    out.push(`## ${name} (${n} single-hand palm/back frames, ${steps.size} steps)`);
    for (const k of Object.keys(cnt) as (keyof typeof cnt)[]) out.push(`  ${k}: ${cnt[k]} (${((100 * cnt[k]) / n).toFixed(1)}%), size median ${(100 * q(size[k]!, 0.5)).toFixed(0)}%, handedness score median ${q(score[k]!, 0.5).toFixed(3)}`);
    out.push(`  mirrored runs: ${runs.length}, frames per run median ${q(runs, 0.5)}, max ${q(runs, 1)}; steps with a mirrored frame ${stepsWithMirror.size}/${steps.size}`);
  }
  out.push('\nok: label and geometry match the asked hand and face. silhouette: wrong left/right label, geometry is the other face of the labelled hand (same outline: handPose\'s smoothed label usually fixes it). mirrored: right label, but the skeleton shows the other face (thumb on the wrong side): handPose reads palm as back. other: anything else.');
  writeFileSync(new URL('./qa1-orient-runs.txt', import.meta.url), out.join('\n') + '\n');
});
