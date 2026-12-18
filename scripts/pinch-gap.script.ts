import { it } from 'vitest';
import { PinchTracker } from '../src/gestures/pinch';
import { GESTURES } from '../src/gestures/config';
import { PROFILES, applyProfile } from '../src/tracking/profiles';
import { LM, type HandFrame } from '../src/tracking/types';
import { activeHand, replay } from '../tests/helpers/pinchEval';
import { loadFixture } from '../tests/helpers/fixtures';

const TIP = { index: LM.INDEX_TIP, middle: LM.MIDDLE_TIP, ring: LM.RING_TIP, pinky: LM.PINKY_TIP } as const;
type F = keyof typeof TIP;
function seg(p: { x: number; y: number; z: number }, a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y + (p.z - a.z) * ab.z) / (ab.x ** 2 + ab.y ** 2 + ab.z ** 2 || 1)));
  return Math.hypot(p.x - a.x - t * ab.x, p.y - a.y - t * ab.y, p.z - a.z - t * ab.z);
}
export function worldGap(h: HandFrame, f: F): number {
  const w = h.worldLandmarks;
  const palm = Math.hypot(w[LM.WRIST]!.x - w[LM.MIDDLE_MCP]!.x, w[LM.WRIST]!.y - w[LM.MIDDLE_MCP]!.y, w[LM.WRIST]!.z - w[LM.MIDDLE_MCP]!.z);
  return seg(w[LM.THUMB_TIP]!, w[TIP[f] - 1]!, w[TIP[f]]!) / palm;
}
it('pinch gaps', () => {
  applyProfile(PROFILES.new);
  if (process.env.DEPTH_OFF) GESTURES.pinch.depth.enabled = false;
  if (process.env.BOOST) { const b = Number(process.env.BOOST); GESTURES.pinch.depth.sideOnBoost = { index: 0, middle: 0, ring: b, pinky: b }; }
  const out: string[] = [];
  const trueG: Record<string, number[]> = {};
  for (const name of ['pinch-test/laptop', 'pinch-test/laptop-2', 'pinch-test/phone', 'pinch-test/phone-2', 'angles/laptop', 'angles/phone']) {
    const rec = loadFixture(name);
    const res = replay(rec, new PinchTracker());
    const serial = new Map<number, number>();
    for (const f of res) {
      const act = activeHand(f.hands);
      for (const [id, s] of f.states) {
        const before = serial.get(id) ?? 0;
        serial.set(id, s.serial);
        if (s.serial <= before || !s.finger || id !== act?.id) continue;
        const l = f.label;
        const g = worldGap(act.hand, s.finger as F);
        const all = (['index', 'middle', 'ring', 'pinky'] as F[]).map((x) => `${x[0]}${worldGap(act.hand, x).toFixed(2)}`).join(' ');
        const orient = (s as unknown as { orientation?: string }).orientation ?? '?';
        const pinchStep = l && l.finger && (l.kind === 'pinch' || l.kind === 'angle');
        if (pinchStep && l!.finger === s.finger) {
          (trueG[`${orient} ${s.finger}`] ??= []).push(g);
          if (l!.orientation === 'side') out.push(`SIDESTEP ${name} ${s.finger} read ${orient} gap ${g.toFixed(2)} [${all}] facing ${((s as unknown as { facing?: number }).facing ?? NaN).toFixed(2)}`);
        }
        else if (!pinchStep) out.push(`FALSE ${name} t ${(f.t / 1000).toFixed(1)} step ${l?.kind}/${l?.orientation}${(l as { angle?: string } | null)?.angle ? '/' + (l as { angle?: string }).angle : ''} read ${s.finger} (${orient}) worldGap ${g.toFixed(2)} [${all}]`);
        else out.push(`WRONG ${name} step ${l?.kind}/${l?.orientation} asked ${l?.finger} read ${s.finger} (${orient}) worldGap ${g.toFixed(2)} [${all}]`);
      }
    }
  }
  const q = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;
  for (const [k, xs] of Object.entries(trueG).sort()) out.push(`TRUE ${k}: n ${xs.length} median ${q(xs, 0.5).toFixed(2)} p90 ${q(xs, 0.9).toFixed(2)} max ${q(xs, 1).toFixed(2)}`);
  console.log('RES\n' + out.join('\n'));
});
