/**
 * Reliability at start and while playing: hand tracking that fails to load leaves no camera on and "Try again"
 * really retries; a camera that stops brings back the start card; the screen is kept awake while playing.
 */
import { expect, test, type Page } from '@playwright/test';

type S = { mode: string; trackerReady: boolean; trackerError: string | null; wakeLock: boolean };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());

/** Keeps every camera stream the page opens, to count the live ones. */
async function countStreams(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __streams: MediaStream[] };
    w.__streams = [];
    const md = navigator.mediaDevices;
    const orig = md.getUserMedia.bind(md);
    md.getUserMedia = async (c) => {
      const s = await orig(c);
      w.__streams.push(s);
      return s;
    };
  });
}
const liveTracks = (page: Page) =>
  page.evaluate(() => (window as unknown as { __streams: MediaStream[] }).__streams.flatMap((s) => s.getVideoTracks()).filter((t) => t.readyState === 'live').length);

test('hand tracking fails to load: no camera left on, and Try again really retries', { tag: '@tracker' }, async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'blocking the model inside the worker is checked in Chromium');
  // Hand tracking loads three times here; under a full parallel run that takes longer than the default minute.
  test.setTimeout(150_000);
  await countStreams(page);
  await context.route('**/models/hand_landmarker.task*', (r) => r.abort());
  await page.goto('./?dev=1');
  await expect.poll(async () => (await state(page)).trackerError, { timeout: 30_000 }).toContain('could not load');
  await expect(page.locator('#start-error')).toBeVisible();
  // Start: the camera starts, hand tracking cannot: the camera is turned off again.
  await page.getByRole('button', { name: /Start camera|Try again/ }).click();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled({ timeout: 30_000 });
  expect(await liveTracks(page)).toBe(0);
  // Still failing: still no camera left on (before, each press opened another stream).
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled({ timeout: 30_000 });
  expect(await liveTracks(page)).toBe(0);
  // The model is reachable again: Try again loads it and play starts, with one camera stream.
  await context.unroute('**/models/hand_landmarker.task*');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  expect(await liveTracks(page)).toBe(1);
});

test('the camera stops while playing: the start card says so, and Start turns it back on', { tag: '@tracker' }, async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium fake camera');
  await countStreams(page);
  // Headless Chromium refuses real wake locks: a stand-in records what the app asks for.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'wakeLock', {
      value: {
        request: async () => {
          const s = { released: false, release: async () => void (s.released = true) };
          return s;
        },
      },
    });
  });
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  // Screen kept on while playing (where the browser has a wake lock).
  await expect.poll(async () => (await state(page)).wakeLock).toBe(true);
  // The camera ends by itself (unplugged, taken by another app): stop() plus the 'ended' event the browser sends then.
  await page.evaluate(() => {
    for (const s of (window as unknown as { __streams: MediaStream[] }).__streams)
      for (const t of s.getVideoTracks()) {
        t.stop();
        t.dispatchEvent(new Event('ended'));
      }
  });
  await expect(page.locator('#start-card')).toBeVisible();
  await expect(page.locator('#start-error')).toContainText('The camera stopped');
  const s = await state(page);
  expect(s.mode).toBe('idle');
  expect(s.wakeLock).toBe(false);
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  expect(await liveTracks(page)).toBe(1);
  await expect.poll(async () => (await state(page)).wakeLock).toBe(true);
});

test('sound suspended while away (another app, the lock screen) resumes on return and on a tap', { tag: '@tracker' }, async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium fake camera');
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  const audioState = () => page.evaluate(() => (window as unknown as { __taut: { state(): { audio: { state: string } | null } } }).__taut.state().audio?.state);
  await expect.poll(audioState).toBe('running');
  type Hooks = { __taut: { suspendAudio(): Promise<void> } };
  // Coming back to the page.
  await page.evaluate(() => (window as unknown as Hooks).__taut.suspendAudio());
  await expect.poll(audioState).toBe('suspended');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(audioState).toBe('running');
  // A tap anywhere.
  await page.evaluate(() => (window as unknown as Hooks).__taut.suspendAudio());
  await expect.poll(audioState).toBe('suspended');
  await page.mouse.click(5, 300);
  await expect.poll(audioState).toBe('running');
  // The browser refuses to resume (iPhone after a call): a message says what to do, and goes when the sound is back.
  await page.evaluate(() => {
    const w = window as unknown as { __resume: typeof AudioContext.prototype.resume };
    w.__resume = AudioContext.prototype.resume;
    AudioContext.prototype.resume = () => Promise.reject(new DOMException('needs a tap', 'NotAllowedError'));
  });
  await page.evaluate(() => (window as unknown as Hooks).__taut.suspendAudio());
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#sound-hint')).toBeVisible({ timeout: 10_000 });
  await page.evaluate(() => (AudioContext.prototype.resume = (window as unknown as { __resume: typeof AudioContext.prototype.resume }).__resume));
  // A finger counts as a tap for iPhone only when it lifts: the end of a touch must resume the sound too.
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch' })));
  await expect.poll(audioState).toBe('running');
  await expect(page.locator('#sound-hint')).toBeHidden();
});

test('Start pressed twice quickly opens one camera; a paused picture plays again on return', { tag: '@tracker' }, async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium fake camera');
  await countStreams(page);
  await page.goto('./?dev=1');
  await page.evaluate(() => {
    const b = document.getElementById('start-button')!;
    b.click();
    b.click();
  });
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  expect(await page.evaluate(() => (window as unknown as { __streams: MediaStream[] }).__streams.length)).toBe(1);
  const paused = () => page.evaluate(() => (document.getElementById('camera') as HTMLVideoElement).paused);
  await page.evaluate(() => (document.getElementById('camera') as HTMLVideoElement).pause());
  expect(await paused()).toBe(true);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(paused).toBe(false);
});
