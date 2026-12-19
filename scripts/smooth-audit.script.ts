/**
 * Display smoothing re-check (Round 1.5): with the drawing predictor
 * (renderPredict.ts) on top of the One Euro display filter, which filter
 * settings give the least lag for no more jitter? Per device, on the pinch
 * test recordings:
 * - jitter: still-hand steps ('open'), the drawn fingertips' movement per
 *   screen frame (60 Hz), median, in hand sizes × 1000;
 * - lag: moving steps ('move', 'swipe', 'point-flick'), how far the drawn
 *   fingertips are from the raw landmarks of a new frame just before it
 *   arrives (what the screen shows vs where the hand is), mean, hand sizes.
 * Raw landmarks are the reference; they carry MediaPipe's own noise, so lag
 * has a noise floor.
 *
 *   npm run audit:smooth
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { TRACKING } from '../src/tracking/config';
import { HandPersistence } from '../src/tracking/coasting';
import { RenderPredictor } from '../src/tracking/renderPredict';
import { imageSize } from '../src/tracking/refind';
import { loadPinchTest } from '../tests/helpers/pinchReport';

const TIPS = [0, 4, 8, 12, 16, 20];

it('smoothing audit', () => {
  const out: string[] = ['minCutoff beta | laptop jitter lag | phone jitter lag (jitter ×1000 hand sizes per screen frame; lag hand sizes)'];
  const saved = { ...TRACKING.oneEuro.image };
  const results: Record<string, Record<string, { jitter: number; lag: number }>> = {};
  for (const minCutoff of [0.3, 0.5, 0.8, 1.2, 2]) {
    for (const beta of [6, 12, 20, 40]) {
      const key = `${minCutoff} ${beta}`;
      results[key] = {};
      for (const device of ['laptop', 'phone'] as const) {
        TRACKING.oneEuro.image = { ...saved, minCutoff, beta };
        const rec = loadPinchTest(device);
        const aspect = rec.source.width / rec.source.height;
        const hp = new HandPersistence({ imageSize: () => rec.source });
        const pred = new RenderPredictor();
        const jit: number[] = [];
        const lag: number[] = [];
        let prevDraw: Map<number, { x: number; y: number }[]> = new Map();
        for (let i = 0; i < rec.frames.length; i++) {
          const f = rec.frames[i]!;
          const kind = f.label?.kind;
          // Lag: before this frame arrives, what is drawn vs the raw landmarks of this frame.
          if (kind === 'move' || kind === 'swipe' || kind === 'point-flick') {
            for (const raw of f.hands) {
              const prevTracked = hp.view(f.t).filter((h) => h.status === 'tracked');
              const hs = imageSize(raw, aspect);
              let best = Infinity;
              for (const h of prevTracked) {
                const d = pred.draw(h.id, h.hand, f.t);
                const e = TIPS.reduce((s, k) => s + Math.hypot((d.landmarks[k]!.x - raw.landmarks[k]!.x) * aspect, d.landmarks[k]!.y - raw.landmarks[k]!.y), 0) / TIPS.length / hs;
                best = Math.min(best, e);
              }
              if (Number.isFinite(best) && best < 2) lag.push(best);
            }
          }
          const tracked = hp.update(f.hands, f.t);
          for (const h of tracked) if (h.status === 'tracked') pred.observe(h.id, h.hand, f.t);
          pred.keep(tracked.map((h) => h.id));
          // Jitter: draw at 60 Hz until the next frame, in still steps.
          const next = rec.frames[i + 1]?.t ?? f.t + 70;
          if (kind === 'open' && next - f.t < 200) {
            for (let t = f.t; t < next; t += 16.7) {
              const now = new Map<number, { x: number; y: number }[]>();
              for (const h of tracked) {
                if (h.status !== 'tracked') continue;
                const d = pred.draw(h.id, h.hand, t);
                const pts = TIPS.map((k) => ({ x: d.landmarks[k]!.x * aspect, y: d.landmarks[k]!.y }));
                const before = prevDraw.get(h.id);
                const hs = imageSize(h.hand, aspect);
                if (before && hs > 0) jit.push((pts.reduce((s, p, k) => s + Math.hypot(p.x - before[k]!.x, p.y - before[k]!.y), 0) / pts.length / hs) * 1000);
                now.set(h.id, pts);
              }
              prevDraw = now;
            }
          } else prevDraw = new Map();
        }
        const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;
        results[key]![device] = { jitter: med(jit), lag: lag.reduce((s, x) => s + x, 0) / Math.max(1, lag.length) };
      }
      const r = results[key]!;
      out.push(`${String(minCutoff).padStart(9)} ${String(beta).padStart(4)} | ${r.laptop!.jitter.toFixed(2).padStart(13)} ${r.laptop!.lag.toFixed(3)} | ${r.phone!.jitter.toFixed(2).padStart(12)} ${r.phone!.lag.toFixed(3)}`);
    }
  }
  TRACKING.oneEuro.image = saved;
  const text = out.join('\n');
  writeFileSync(new URL('./smooth-audit.last.txt', import.meta.url), text + '\n');
  console.log(text);
});
