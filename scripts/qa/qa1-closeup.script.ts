/** QA-1: frame-by-frame look at the close-up and hand-leaves clips: hand size, edge cut-off, label, gaps with no hand. Output: qa1-closeup.txt */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { handSizePx } from '../../src/tracking/coasting';
import { loadFixture } from '../../tests/helpers/fixtures';

it('close-up', () => {
  const out: string[] = [];
  for (const name of ['recordings/close-up', 'recordings/hand-leaves']) {
    const rec = loadFixture(name);
    const { width: w, height: h } = rec.source;
    out.push(`## ${name} ${w}x${h}`);
    const line: string[] = [];
    for (const fr of rec.frames) {
      const hs = fr.hands.map((x) => {
        const s = handSizePx(x, w, h) / Math.min(w, h);
        const xs = x.landmarks.map((p) => p.x), ys = x.landmarks.map((p) => p.y);
        const cut = Math.min(...xs) < 0 || Math.max(...xs) > 1 || Math.min(...ys) < 0 || Math.max(...ys) > 1;
        return `${(100 * s).toFixed(0)}%${cut ? 'C' : ''}${x.handedness.label[0]}${x.handedness.score.toFixed(2)}`;
      });
      line.push(`${(fr.t / 1000).toFixed(1)}:${hs.join('+') || '-'}`);
    }
    for (let i = 0; i < line.length; i += 12) out.push('  ' + line.slice(i, i + 12).join(' '));
  }
  out.push('size = landmark box larger side / image shorter side; C = some landmark outside the image; L/R + score = MediaPipe label; - = no hand');
  writeFileSync(new URL('./qa1-closeup.txt', import.meta.url), out.join('\n') + '\n');
});
