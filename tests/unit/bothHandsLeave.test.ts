/**
 * Recorded stretches (tests/fixtures/recordings): both hands leave the camera mid-stretch, so the recording is cut
 * there (once the string is pulled out: 1.5 palm lengths) and nothing more is seen. The string must pin at its last steady length, not be cancelled.
 */
import { describe, expect, it } from 'vitest';
import { loadFixture } from '../helpers/fixtures';
import { PlayPipeline } from '../../src/gestures/pipeline';
import type { StringEvent } from '../../src/model/strings';

describe('both hands leave mid-stretch (recordings)', () => {
  for (const name of ['stretch', 'pinch-index']) {
    it(`${name}: the string pins at the length it had, after 0.5 s`, () => {
      const rec = loadFixture(`recordings/${name}`);
      const size = { width: rec.source.width, height: rec.source.height };
      const p = new PlayPipeline(() => size);
      const frame = (t: number, hands: (typeof rec.frames)[number]['hands']) => p.frame({ t, hands, poses: null, size, mirrored: rec.source.mirrored, screen: null });
      let createdAt: number | null = null;
      let cutAt: number | null = null;
      let lengthBefore = 0;
      for (const f of rec.frames) {
        const out = frame(f.t, f.hands);
        if (createdAt === null && out.strings.some((e) => e.type === 'created')) createdAt = f.t;
        const live = p.engine.board.live;
        if (createdAt !== null && live && f.t - createdAt >= 300 && live.lengthPalms >= 1.5) {
          cutAt = f.t;
          lengthBefore = Math.hypot(live.a.x - live.b.x, live.a.y - live.b.y);
          break;
        }
      }
      expect(cutAt, 'a string held 300 ms and pulled out in the recording').not.toBeNull();
      const id = p.engine.board.live!.id;
      const events: StringEvent[] = [];
      for (let t = cutAt! + 33; t <= cutAt! + 1500; t += 33) events.push(...frame(t, []).strings);
      expect(events.some((e) => e.type === 'cancelled')).toBe(false);
      expect(events).toContainEqual(expect.objectContaining({ type: 'pinned' }));
      const s = p.engine.board.strings.find((x) => x.id === id)!;
      expect(s.state).toBe('pinned');
      // Its last steady length: where the fingers were last closed, close to the length just before they left.
      const length = Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y);
      expect(Math.abs(length - lengthBefore) / lengthBefore).toBeLessThan(0.15);
      // The camera stopped and comes back: the string is still there. A plain reset clears it.
      p.resetHands(cutAt! + 4900);
      frame(cutAt! + 5000, []);
      expect(p.engine.board.strings.map((x) => [x.id, x.state])).toEqual([[id, 'pinned']]);
      p.reset();
      expect(p.engine.board.strings).toHaveLength(0);
    });
  }
});
