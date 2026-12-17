import { describe, expect, it } from 'vitest';
import { BLUR, blurPlan, describeCaps, tooDark } from '../../src/camera/blur';

const phone = { focusMode: ['manual', 'single-shot', 'continuous'], exposureMode: ['manual', 'continuous'], exposureTime: { min: 1, max: 1250 }, frameRate: { min: 1, max: 30 } };

describe('camera settings against motion blur', () => {
  it('phones: continuous focus and a 24 fps floor; manual exposure only on request', () => {
    expect(blurPlan(phone, { focusMode: 'single-shot' }, { mobile: true, shortExposure: false }).map((s) => s.what)).toEqual(['focus continuous', 'at least 24 fps']);
    const short = blurPlan(phone, { focusMode: 'continuous' }, { mobile: true, shortExposure: true });
    expect(short.map((s) => s.what)).toEqual(['at least 24 fps', 'manual exposure 8.3 ms']);
    expect(short[1]!.constraints).toEqual({ exposureMode: 'manual', exposureTime: BLUR.shortExposure });
  });
  it('laptops are never changed; cameras without these controls get nothing', () => {
    expect(blurPlan(phone, {}, { mobile: false, shortExposure: true })).toEqual([]);
    expect(blurPlan({}, {}, { mobile: true, shortExposure: true })).toEqual([]);
    expect(blurPlan({ frameRate: { max: 15 } }, {}, { mobile: true, shortExposure: false })).toEqual([]);
  });
  it('a change is undone only when the picture ends dark and much darker', () => {
    expect(tooDark(0.5, 0.25)).toBe(true);
    expect(tooDark(0.5, 0.4)).toBe(false); // still bright enough
    expect(tooDark(0.28, 0.26)).toBe(false); // was already dim; barely changed
  });
  it('describes what the camera supports', () => {
    expect(describeCaps(phone, { focusMode: 'continuous', frameRate: 29.97 })).toBe('focus manual/single-shot/continuous (continuous), exposure manual/continuous, exposure time 1–1250, fps 1–30 (30)');
  });
});
