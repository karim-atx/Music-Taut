/**
 * The camera on an upright phone, with stand-ins for the browser: phones that ignore the request, swap its sides,
 * refuse it or are turned quickly; and a camera whose picture never plays is switched off again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyBlurSettings } from '../../src/camera/blur';
import { startCamera, swapAxes, videoConstraints } from '../../src/camera/camera';

type Size = { width: number; height: number };
let portrait = true;
const ideal = (c: MediaTrackConstraints): Size => ({ width: (c.width as { ideal: number }).ideal, height: (c.height as { ideal: number }).ideal });

/** A phone whose camera answers each request with `answer`. */
function phone(answer: (asked: Size) => Size, opts: { play?: () => Promise<void>; apply?: () => Promise<void> } = {}) {
  const video = { videoWidth: 0, videoHeight: 0, play: opts.play ?? (async () => {}), addEventListener: () => {}, srcObject: null as unknown };
  let constraints: MediaTrackConstraints = {};
  const asks: MediaTrackConstraints[] = [];
  const deliver = (c: MediaTrackConstraints) => {
    constraints = c;
    asks.push(c);
    const s = answer(ideal(c));
    video.videoWidth = s.width;
    video.videoHeight = s.height;
  };
  const track = {
    stop: vi.fn(),
    getSettings: () => ({}),
    getConstraints: () => constraints,
    applyConstraints: async (c: MediaTrackConstraints) => {
      await opts.apply?.();
      deliver(c);
    },
  };
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  vi.stubGlobal('navigator', {
    maxTouchPoints: 5,
    mediaDevices: {
      getUserMedia: async ({ video: c }: { video: MediaTrackConstraints }) => {
        deliver(c);
        return stream;
      },
    },
  });
  return { video: video as unknown as HTMLVideoElement, track, asks };
}

beforeEach(() => {
  portrait = true;
  vi.stubGlobal('location', { search: '' });
  vi.stubGlobal('window', { matchMedia: (q: string) => ({ matches: q.includes('coarse') || portrait }) });
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('upright camera request', () => {
  it('a phone that delivers what was asked: one request, nothing more', async () => {
    const p = phone((a) => a);
    const cam = await startCamera(p.video);
    await cam.setOrientation(true);
    expect([cam.width, cam.height]).toEqual([960, 1280]);
    expect(p.asks).toHaveLength(1);
  });

  it('a phone that turns the request sideways: asked once more with the sides swapped, remembered after rotating', async () => {
    // Upright, the sides come back swapped; sideways they are as asked.
    const p = phone((a) => (portrait ? { width: a.height, height: a.width } : a));
    const cam = await startCamera(p.video);
    expect(cam.portrait).toBe(false);
    await cam.setOrientation(true);
    expect([cam.width, cam.height]).toEqual([960, 1280]);
    expect(p.asks).toHaveLength(2);
    portrait = false;
    await cam.setOrientation(false);
    expect([cam.width, cam.height]).toEqual([1280, 720]);
    portrait = true;
    await cam.setOrientation(true);
    expect([cam.width, cam.height]).toEqual([960, 1280]);
    expect(p.asks).toHaveLength(4);
  });

  it('a phone that always gives 16:9 landscape: tried both ways once, then left alone', async () => {
    const p = phone(() => ({ width: 1280, height: 720 }));
    const cam = await startCamera(p.video);
    await cam.setOrientation(true);
    expect([cam.width, cam.height]).toEqual([1280, 720]);
    expect(p.asks).toHaveLength(3);
    expect(p.asks[2]).toEqual(p.asks[0]);
    await cam.setOrientation(true);
    expect(p.asks).toHaveLength(3);
  });

  it('turned twice while the camera is still switching: ends the way the phone is held', async () => {
    const p = phone((a) => a, { apply: () => new Promise((r) => setTimeout(r, 400)) });
    const cam = await startCamera(p.video);
    const turns = [cam.setOrientation(false), cam.setOrientation(true), cam.setOrientation(false)];
    await Promise.all(turns);
    expect([cam.width, cam.height]).toEqual([1280, 720]);
  });

  it('a refused rotation is reported, and the next rotation asks again', async () => {
    let refuse = false;
    const p = phone((a) => a, { apply: async () => { if (refuse) throw new Error('OverconstrainedError'); } });
    const cam = await startCamera(p.video);
    refuse = true;
    await expect(cam.setOrientation(false)).rejects.toThrow('Overconstrained');
    expect([cam.width, cam.height]).toEqual([960, 1280]);
    refuse = false;
    await cam.setOrientation(false);
    expect([cam.width, cam.height]).toEqual([1280, 720]);
  });

  it('swapAxes swaps the sides and turns the ratio over', () => {
    expect(swapAxes(videoConstraints(true, false, true))).toEqual(expect.objectContaining({ width: { ideal: 1280 }, height: { ideal: 960 }, aspectRatio: { ideal: 4 / 3 } }));
  });
});

it('a camera whose picture does not play is switched off again, with a camera message', async () => {
  const p = phone((a) => a, { play: () => Promise.reject(new DOMException('interrupted', 'AbortError')) });
  await expect(startCamera(p.video)).rejects.toMatchObject({ kind: 'in-use' });
  expect(p.track.stop).toHaveBeenCalled();
});

it('the settings against motion blur keep the upright 3:4 request, and a rotation keeps those settings', async () => {
  const p = phone((a) => a);
  const cam = await startCamera(p.video);
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
  Object.assign(p.track, { getCapabilities: () => ({ focusMode: ['continuous'], frameRate: { max: 60 } }) });
  await applyBlurSettings(p.track as unknown as MediaStreamTrack, p.video, { mobile: true, shortExposure: false });
  const last = p.asks.at(-1)!;
  expect(ideal(last)).toEqual({ width: 960, height: 1280 });
  expect(last.advanced).toEqual([{ focusMode: 'continuous' }, { frameRate: { min: 24, ideal: 30 } }]);
  await cam.setOrientation(false);
  expect(p.asks.at(-1)!.advanced).toEqual(last.advanced);
});

describe('the larger picture for far players', () => {
  it('keeps the shape and the focus settings, turns with the phone, and goes back', async () => {
    const p = phone((a) => a);
    const cam = await startCamera(p.video);
    await p.track.applyConstraints({ ...p.asks[0], advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] });
    expect(await cam.setLarge(true)).toBe(true);
    expect([cam.width, cam.height]).toEqual([1440, 1920]);
    // The size goes first without the focus setting (Chrome ignores it otherwise), then with it.
    expect(p.asks.slice(-2).map((a) => a.advanced?.length ?? 0)).toEqual([0, 1]);
    await cam.setOrientation(false);
    expect([cam.width, cam.height]).toEqual([1920, 1080]);
    expect(await cam.setLarge(false)).toBe(true);
    expect([cam.width, cam.height]).toEqual([1280, 720]);
  });

  it('a camera with no larger picture, or whose larger picture shows another part of the view: back to the usual one', async () => {
    for (const answer of [(a: Size) => ({ width: Math.min(a.width, 960), height: Math.min(a.height, 1280) }), (a: Size) => (a.height > 1280 ? { width: 1080, height: 1920 } : a)]) {
      const p = phone(answer);
      const cam = await startCamera(p.video);
      expect(await cam.setLarge(true)).toBe(false);
      expect([cam.width, cam.height]).toEqual([960, 1280]);
      expect(ideal(p.asks.at(-1)!)).toEqual({ width: 960, height: 1280 });
    }
  });

  it('refused with an error: the usual size again, and later rotations still work', async () => {
    let refuse = false;
    const p = phone((a) => a, { apply: async () => { if (refuse) { refuse = false; throw new Error('OverconstrainedError'); } } });
    const cam = await startCamera(p.video);
    refuse = true;
    expect(await cam.setLarge(true)).toBe(false);
    await cam.setOrientation(false);
    expect([cam.width, cam.height]).toEqual([1280, 720]);
  });

  it('asked for while the phone is turning: waits its turn', async () => {
    const p = phone((a) => a, { apply: () => new Promise((r) => setTimeout(r, 300)) });
    const cam = await startCamera(p.video);
    const [, ok] = await Promise.all([cam.setOrientation(false), cam.setLarge(true)]);
    expect(ok).toBe(true);
    expect([cam.width, cam.height]).toEqual([1920, 1080]);
  });
});
