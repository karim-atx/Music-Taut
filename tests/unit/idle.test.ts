import { describe, expect, it } from 'vitest';
import { IDLE, IdleWatch } from '../../src/tracking/idle';

describe('nobody in front of the camera', () => {
  it('slows detection after a minute without hands, and the first hand ends it at once', () => {
    const w = new IdleWatch();
    w.active(1000);
    expect(w.gapMs(1000 + IDLE.afterMs)).toBe(0);
    expect(w.gapMs(1001 + IDLE.afterMs)).toBe(125);
    w.active(90_000);
    expect(w.gapMs(90_001)).toBe(0);
  });
});
