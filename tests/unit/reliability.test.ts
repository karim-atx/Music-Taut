/**
 * Reliability (no camera, no MediaPipe): the screen wake lock, a camera frame loop that survives an error, a failed
 * main-thread frame that does not stop tracking, and a pose model that failed to load is not asked again each frame.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SoundHint } from '../../src/ui/soundHint';
import { ScreenWakeLock } from '../../src/ui/wakeLock';

describe('screen wake lock', () => {
  const fakeApi = () => {
    const sentinels: { released: boolean; release(): Promise<void> }[] = [];
    return {
      sentinels,
      api: {
        request: vi.fn(async () => {
          const s = { released: false, release: async () => void (s.released = true) };
          sentinels.push(s);
          return s;
        }),
      },
    };
  };

  it('held while playing, asked for again when the page comes back (the browser dropped it), let go after', async () => {
    const { api, sentinels } = fakeApi();
    let visible = true;
    const lock = new ScreenWakeLock(api, () => visible);
    await lock.request();
    expect(lock.held).toBe(true);
    // Hidden: the browser releases it.
    visible = false;
    sentinels[0]!.released = true;
    expect(lock.held).toBe(false);
    visible = true;
    await lock.onVisible();
    expect(lock.held).toBe(true);
    expect(api.request).toHaveBeenCalledTimes(2);
    lock.release();
    expect(lock.held).toBe(false);
    expect(sentinels[1]!.released).toBe(true);
    // Not playing: coming back does not ask again.
    await lock.onVisible();
    expect(api.request).toHaveBeenCalledTimes(2);
  });

  it('asked twice at once (Start tap, then live): one lock, and letting go frees it', async () => {
    const { api, sentinels } = fakeApi();
    const lock = new ScreenWakeLock(api, () => true);
    await Promise.all([lock.request(), lock.request(), lock.onVisible()]);
    expect(api.request).toHaveBeenCalledTimes(1);
    lock.release();
    expect(sentinels.every((s) => s.released)).toBe(true);
  });

  it('no Wake Lock API, or a refusal: nothing breaks', async () => {
    const none = new ScreenWakeLock(undefined, () => true);
    await none.request();
    expect(none.supported).toBe(false);
    const refusing = new ScreenWakeLock({ request: () => Promise.reject(new Error('NotAllowedError')) }, () => true);
    await expect(refusing.request()).resolves.toBeUndefined();
    expect(refusing.held).toBe(false);
  });
});

describe('camera frame loop', () => {
  it('an error while handling one frame does not stop the next ones', async () => {
    vi.stubGlobal('location', { search: '' });
    const { onEachVideoFrame } = await import('../../src/camera/camera');
    const callbacks: ((now: number) => void)[] = [];
    const video = { requestVideoFrameCallback: (cb: (now: number) => void) => callbacks.push(cb), cancelVideoFrameCallback: () => {} } as unknown as HTMLVideoElement;
    const seen: number[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onEachVideoFrame(video, (now) => {
      seen.push(now);
      if (now === 2) throw new Error('detection threw');
    });
    for (let i = 1; i <= 4; i++) callbacks[i - 1]!(i);
    expect(seen).toEqual([1, 2, 3, 4]);
    warn.mockRestore();
  });
});

describe('sound hint', () => {
  it('shows after 1.5 s without sound, goes when it runs again, and gives up when a tap did not help', () => {
    const h = new SoundHint();
    expect(h.update(true, 0)).toBe(false);
    expect(h.update(false, 100)).toBe(false);
    expect(h.update(false, 1600)).toBe(true);
    expect(h.update(true, 1700)).toBe(false);
    expect(h.update(false, 2000)).toBe(false);
    expect(h.update(false, 3500)).toBe(true);
    h.tapped(4000);
    expect(h.update(false, 5000)).toBe(true);
    expect(h.update(false, 7100)).toBe(false);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.doUnmock('../../src/tracking/landmarker');
});

describe('main-thread tracking (?detect=main)', () => {
  it('a failed frame is a rejected promise (never a throw), and the next frame works', async () => {
    vi.stubGlobal('location', { search: '?detect=main' });
    let calls = 0;
    vi.doMock('../../src/tracking/landmarker', async (orig) => ({
      ...(await orig<typeof import('../../src/tracking/landmarker')>()),
      createLandmarker: async () => ({
        delegate: 'CPU',
        landmarker: {
          detectForVideo: () => {
            calls++;
            if (calls === 1) throw new Error('GL context lost');
            return { landmarks: [], worldLandmarks: [], handedness: [] };
          },
          setOptions: async () => {},
          close: () => {},
        },
      }),
    }));
    const { createTracker } = await import('../../src/tracking/handLandmarker');
    const t = await createTracker();
    expect(t.thread).toBe('main');
    const video = {} as HTMLVideoElement;
    let first: Promise<unknown> | undefined;
    expect(() => (first = t.detect(video, 1))).not.toThrow();
    await expect(first).rejects.toThrow('GL context lost');
    await expect(t.detect(video, 2)).resolves.toEqual(expect.objectContaining({ hands: [] }));
  });
});

describe('pose worker', () => {
  it('a pose model that failed to load is not sent frames again; a single failed pose frame does not stop pose', async () => {
    vi.stubGlobal('location', { search: '' });
    vi.stubGlobal('ImageBitmap', class {});
    vi.stubGlobal('createImageBitmap', async () => ({ close() {} }));
    const poseFrames: number[] = [];
    let poseMode: 'frame-error' | 'load-failed' = 'frame-error';
    let poseWorkers = 0;
    class FakeWorker {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onerror: unknown = null;
      private readonly pose: boolean;
      constructor(url: URL) {
        this.pose = String(url).includes('pose');
        if (this.pose) poseWorkers++;
      }
      postMessage(msg: { type: string; id?: number }) {
        const reply = (data: unknown) => queueMicrotask(() => this.onmessage?.({ data }));
        if (this.pose) {
          if (msg.type !== 'pose') return;
          poseFrames.push(msg.id!);
          reply(poseMode === 'load-failed' ? { type: 'pose-result', id: msg.id, poses: null, poseMs: 0, error: 'no model', loadFailed: true } : { type: 'pose-result', id: msg.id, poses: null, poseMs: 0, error: 'one frame' });
          return;
        }
        if (msg.type === 'init') reply({ type: 'ready', delegate: 'GPU', loadMs: 1, warmupMs: 1 });
        if (msg.type === 'frame') reply({ type: 'result', id: msg.id, hands: [], detectionMs: 1 });
      }
      terminate() {}
    }
    vi.stubGlobal('Worker', FakeWorker);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { createTracker } = await import('../../src/tracking/handLandmarker');
    const t = await createTracker();
    const video = {} as HTMLVideoElement;
    const settle = () => new Promise((r) => setTimeout(r, 0));
    // One failed pose frame: pose keeps going.
    for (let i = 0; i < 3; i++) {
      await t.detect(video, i, { pose: true });
      await settle();
    }
    const afterFrameErrors = poseFrames.length;
    expect(afterFrameErrors).toBeGreaterThanOrEqual(2);
    // The model failed to load: no more pose frames, however many are asked for.
    poseMode = 'load-failed';
    await t.detect(video, 10, { pose: true });
    await settle();
    await t.detect(video, 11, { pose: true });
    await settle();
    const atFailure = poseFrames.length;
    for (let i = 12; i < 20; i++) {
      await t.detect(video, i, { pose: true });
      await settle();
    }
    expect(poseFrames.length).toBe(atFailure);
    expect(poseWorkers).toBe(1);
    warn.mockRestore();
  });
});
