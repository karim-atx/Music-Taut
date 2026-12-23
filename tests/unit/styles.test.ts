/** Playing styles: how each looks (render/styleLines.ts), and that the choice is kept in a decision log and replayed. */
import { describe, expect, it } from 'vitest';
import { compareDecisions, replayDecisions } from '../../src/dev/decisionLog';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { STYLES } from '../../src/model/styles';
import { styleLook } from '../../src/render/styleLines';
import { styleIcon } from '../../src/ui/styleIcons';
import { simulateLive } from '../helpers/liveSim';
import { recording, stringScenario } from '../helpers/synthetic';

describe('how a style looks', () => {
  it('draws the number of lines the style names, meeting at the first anchor', () => {
    for (const s of STYLES) {
      const look = styleLook(s.id, 1234, 0.5, false);
      expect(look.lines, s.id).toHaveLength(s.lines);
      for (const l of look.lines) expect(Math.abs(l.offset(0)), s.id).toBeLessThan(1e-9);
    }
  });

  it('Double lines are close and meet at both ends; Chord lines fan out', () => {
    const d = styleLook('double', 0, 0, false).lines;
    expect(d[1]!.offset(0.5) - d[0]!.offset(0.5)).toBe(6);
    expect(d[1]!.offset(1)).toBeCloseTo(0);
    const c = styleLook('chord', 0, 0, false).lines;
    expect(c[2]!.offset(1)).toBeGreaterThan(c[2]!.offset(0.5));
  });

  it('Harmonic stands still at its middle, and swings beside it', () => {
    const h = styleLook('harmonic', 0, 1, false);
    expect(h.swing(0.5)).toBeCloseTo(0);
    expect(h.swing(0.2)).toBeGreaterThan(0.5);
    expect(h.midpoint).toBe(true);
  });

  it('Arpeggio lights one line at a time, fewer than three changes a second', () => {
    const lit = new Set<number>();
    let changes = 0;
    let last = -1;
    for (let t = 0; t < 3000; t += 10) {
      const a = styleLook('arpeggio', t, 0, false).lines.map((l) => l.alpha);
      const i = a.indexOf(1);
      expect(a.filter((x) => x === 1)).toHaveLength(1);
      if (i !== last && last !== -1) changes++;
      last = i;
      lit.add(i);
    }
    expect(lit.size).toBe(3);
    expect(changes / 3).toBeLessThan(3);
  });

  it('with reduced motion nothing moves by itself', () => {
    for (const s of STYLES) {
      const at = (t: number) => {
        const k = styleLook(s.id, t, 0, true);
        return JSON.stringify([k.bloom, k.lines.map((l) => [l.alpha, l.offset(0.31)])]);
      };
      expect(at(0), s.id).toBe(at(777));
    }
    const at = (t: number) => styleLook('tremolo', t, 0, false).lines[0]!.offset(0.31);
    expect(at(0)).not.toBe(at(777));
  });

  it('every style has an icon', () => {
    for (const s of STYLES) expect(styleIcon(s.id)).toContain('<path');
    expect(new Set(STYLES.map((s) => styleIcon(s.id))).size).toBe(7);
  });
});

describe('the chosen style', () => {
  it('goes on new strings, survives a reset, and any instrument can have any style', () => {
    const p = new PlayPipeline(() => ({ width: 640, height: 480 }));
    p.act({ type: 'picker', instrument: 'bass' }, 0);
    p.act({ type: 'style', style: 'tremolo' }, 0);
    p.reset();
    for (const f of stringScenario()) p.frame({ t: f.t, hands: f.hands, poses: null, size: { width: 640, height: 480 }, mirrored: true, screen: null });
    expect(p.engine.board.strings.map((s) => [s.instrument, s.style, s.state])).toEqual([['bass', 'tremolo', 'pinned']]);
    const r = p.act({ type: 'set-style', stringId: 1, style: 'drone' }, 3000);
    expect(r.strings).toEqual([expect.objectContaining({ type: 'style', from: 'tremolo' })]);
    expect(p.act({ type: 'set-style', stringId: 1, style: 'drone' }, 3000).strings).toEqual([]);
  });

  it('a logged session replays to the same decisions, styles included', () => {
    const rec = simulateLive(recording(stringScenario()), {
      initial: [{ type: 'picker', instrument: 'oud' }, { type: 'style', style: 'chord' }],
      actions: [{ afterFrame: 45, action: { type: 'set-style', stringId: 1, style: 'tremolo' } }, { afterFrame: 50, action: { type: 'style', style: 'single' } }],
    });
    const seen: string[] = [];
    const replay = replayDecisions(rec, { onFrame: (i, p) => seen.push(`${i}:${p.engine.board.strings[0]?.style ?? '-'}/${p.engine.board.style}`) });
    expect(compareDecisions(rec, replay)).toEqual([]);
    expect(rec.frames.flatMap((f) => f.decision!.strings).find((e) => e.type === 'created')).toEqual(expect.objectContaining({ style: 'chord', instrument: 'oud' }));
    expect(seen).toContain('45:chord/chord');
    expect(seen).toContain('46:tremolo/chord');
    expect(seen).toContain('51:tremolo/single');
  });
});
