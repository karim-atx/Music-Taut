/**
 * QA-1: can the pose tell which hand is which (left/right) better than the hand
 * model's label? On frames with a pose result in single-hand steps: the hand's
 * wrist is matched to the nearer pose wrist (pose landmark 15 = the person's
 * left, 16 = right; PoseFrame.wrists[0], [1]); compared with the asked hand and
 * with MediaPipe's hand label. Output: qa1-pose-chirality.txt
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { loadFixture } from '../../tests/helpers/fixtures';

it('pose chirality', () => {
  const out: string[] = [];
  for (const name of ['pinch-test/laptop', 'pinch-test/laptop-2', 'pinch-test/phone', 'pinch-test/phone-2', 'angles/phone']) {
    const rec = loadFixture(name);
    let w = rec.source.width, h = rec.source.height;
    let n = 0, poseOk = 0, labelOk = 0, poseNear = 0;
    for (const fr of rec.frames) {
      if (fr.size) ({ width: w, height: h } = fr.size);
      const l = fr.label;
      if (!fr.poses?.length || !l || l.hand === 'both') continue;
      const hs = fr.hands.filter((x) => !x.source);
      if (hs.length !== 1) continue;
      const hand = hs[0]!;
      const ar = w / h;
      let best = { d: Infinity, side: '' };
      for (const p of fr.poses) p.wrists.forEach((wr, i) => {
        if (!wr) return;
        const d = Math.hypot((wr.x - hand.landmarks[0]!.x) * ar, wr.y - hand.landmarks[0]!.y);
        if (d < best.d) best = { d, side: i === 0 ? 'left' : 'right' };
      });
      if (!best.side) continue;
      n++;
      if (best.d < 0.15) poseNear++;
      if (best.side === l.hand) poseOk++;
      if ((hand.handedness.label === 'Left') === (l.hand === 'left')) labelOk++;
    }
    const pc = (a: number) => (n ? `${((100 * a) / n).toFixed(1)}%` : '-');
    out.push(`${name}: ${n} frames; nearest pose wrist is the asked hand ${pc(poseOk)} (wrist within 0.15 image heights: ${pc(poseNear)}); hand-model label is the asked hand ${pc(labelOk)}`);
  }
  writeFileSync(new URL('./qa1-pose-chirality.txt', import.meta.url), out.join('\n') + '\n');
});
