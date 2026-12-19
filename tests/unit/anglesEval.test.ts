import { describe, expect, it } from 'vitest';
import { anglesTest } from '../../src/dev/guidedTests';
import type { LandmarkRecording } from '../../src/dev/recordingFormat';
import type { FrameLabel, HandFrame, LandmarkFrame } from '../../src/tracking/types';
import { anglesReport, evaluateAngles } from '../helpers/anglesEval';
import { OPEN_HAND, pinching, recording, rotated } from '../helpers/synthetic';

const YAW: Record<string, number> = { palm: 0, 'thumb-side': -70, back: 170, 'pinky-side': 70, 'fingers-at-camera': 0, 'tilt-up': 0, 'tilt-down': 0 };

/** A synthetic angles-test recording of the right hand only; `hide` drops the hand in some cards, `crop` marks it as re-found. */
function synth(hide: (l: FrameLabel) => boolean, crop: (l: FrameLabel) => boolean): LandmarkRecording {
  const test = anglesTest();
  const steps = [];
  const frames: LandmarkFrame[] = [];
  let t = 0;
  for (const [i, s] of test.steps.entries()) {
    const label: FrameLabel = { step: i, kind: s.kind, hand: s.hand, orientation: s.orientation, finger: s.finger, ...(s.angle ? { angle: s.angle } : {}) };
    steps.push({ ...label, startMs: t, endMs: t + s.ms });
    for (const end = t + s.ms; t < end; t += 66) {
      if (s.hand !== 'right' && s.kind !== 'intro') continue;
      const base = s.finger ? pinching(OPEN_HAND, 'index') : OPEN_HAND;
      let hand: HandFrame = rotated(base, YAW[s.angle ?? 'palm']!, 16 / 9);
      if (crop(label)) hand = { ...hand, source: 'refind' };
      frames.push({ t, hands: hide(label) ? [] : [hand], label });
    }
  }
  return { ...recording(frames), pinchTest: { version: 1, speed: 1, steps, test: 'angles' } };
}

describe('angles test evaluation', () => {
  it('reports per angle what was seen and kept, crop-found frames, and id changes', () => {
    // The back is lost entirely by MediaPipe (a 2 s gap: the hand is dropped); the little-finger side is found only by re-find crops.
    const rec = synth((l) => l.angle === 'back' && !l.finger, (l) => l.angle === 'pinky-side');
    const r = evaluateAngles(rec);
    const row = (angle: string, pinch: boolean) => r.rows.find((x) => x.angle === angle && x.pinch === pinch)!;
    expect(row('palm', false).seen).toBe(1);
    expect(row('back', false).seen).toBe(0);
    expect(row('pinky-side', false).fromCrops).toBe(1);
    expect(row('thumb-side', false).jitter).toBeCloseTo(0, 6); // a perfectly still synthetic hand
    // The 2 s gap is longer than coasting: the hand comes back with a new id.
    expect(r.idChanges).toBeGreaterThanOrEqual(1);
    // Without the crop-found hands, the little-finger side is not seen at all.
    const before = evaluateAngles(rec, { withoutCrops: true });
    expect(before.rows.find((x) => x.angle === 'pinky-side' && !x.pinch)!.seen).toBe(0);
    expect(anglesReport('synthetic', r)).toContain('id changes while turning');
  });

  it('a hand seen throughout keeps one id', () => {
    const r = evaluateAngles(synth(() => false, () => false));
    expect(r.idChanges).toBe(0);
    expect(r.rows.every((x) => x.kept === 1)).toBe(true);
  });
});
