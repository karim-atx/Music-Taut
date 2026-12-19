import { afterEach, describe, expect, it } from 'vitest';
import { GESTURES } from '../../src/gestures/config';
import { TRACKING } from '../../src/tracking/config';
import { DEFAULT_PROFILE, LIVE_ONLY, MECHANISMS, PROFILES, applyProfile, profileFromParams, withMechanism } from '../../src/tracking/profiles';

afterEach(() => applyProfile(PROFILES[DEFAULT_PROFILE]));

describe('tracking profiles', () => {
  it('the built-in settings are the default profile (new)', () => {
    expect(DEFAULT_PROFILE).toBe('new');
    const t = PROFILES.new;
    expect(TRACKING.confidence).toEqual({ minHandDetectionConfidence: t.confidence.detection, minHandPresenceConfidence: t.confidence.presence, minTrackingConfidence: t.confidence.tracking });
    expect({ minMs: TRACKING.coasting.minMs, frames: TRACKING.coasting.frames, maxMs: TRACKING.coasting.maxMs }).toEqual(t.coasting);
    expect(TRACKING.oneEuro.image).toEqual(t.oneEuro);
    expect(TRACKING.features).toEqual(t.features);
    expect(GESTURES.pinch.uncertain.enabled).toBe(t.hiddenHold);
    expect(GESTURES.pinch.uncertain.edgeCut).toBe(t.edgeCut);
  });

  it('baseline is MediaPipe as it comes: default confidences, no crops, nothing extra', () => {
    const b = PROFILES.baseline;
    expect(b.confidence).toEqual({ detection: 0.5, presence: 0.5, tracking: 0.5 });
    expect(Object.entries(b.features).filter(([k, v]) => k !== 'confirmFrames' && v)).toEqual([]);
    expect(b.features.confirmFrames).toBe(1);
    expect(b.hiddenHold || b.predict || b.edgeCut).toBe(false);
  });

  it('current is the Round 1.5 build', () => {
    const c = PROFILES.current;
    expect(c.confidence).toEqual({ detection: 0.35, presence: 0.3, tracking: 0.5 });
    expect(c.features.refindCrops && c.features.poseSeeds && c.features.zoomCrop && c.features.rejection && c.features.fastCoast).toBe(true);
    expect(c.coasting).toEqual({ minMs: 300, frames: 5, maxMs: 450 });
  });

  it('every mechanism can be switched on and off by name; ?config and ?mech pick them', () => {
    for (const m of MECHANISMS) {
      const on = withMechanism(PROFILES.baseline, m, true);
      expect(JSON.stringify(on), m).not.toBe(JSON.stringify(PROFILES.baseline));
      expect(JSON.stringify(withMechanism(on, m, false)), m).toBe(JSON.stringify(PROFILES.baseline));
    }
    expect(LIVE_ONLY.has('refindCrops')).toBe(true);
    const p = profileFromParams(new URLSearchParams('config=baseline&mech=+refindCrops,-nothing,+confirmFrames'));
    expect(p.name).toBe('baseline');
    expect(p.profile.features.refindCrops).toBe(true);
    expect(p.profile.features.confirmFrames).toBe(3);
    expect(p.changed).toEqual(['+refindCrops', '+confirmFrames']);
    expect(profileFromParams(new URLSearchParams('')).name).toBe('new');
    expect(profileFromParams(new URLSearchParams('config=nope')).name).toBe('new');
  });

  it('applyProfile sets the tracking and gesture settings', () => {
    applyProfile(PROFILES.current);
    expect(TRACKING.features.refindCrops).toBe(true);
    expect(TRACKING.coasting.maxMs).toBe(450);
    expect(GESTURES.pinch.uncertain.enabled).toBe(true);
    applyProfile(PROFILES.baseline);
    expect(TRACKING.confidence.minHandPresenceConfidence).toBe(0.5);
    expect(TRACKING.features.duplicates).toBe(false);
  });
});
