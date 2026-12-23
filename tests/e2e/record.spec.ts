/**
 * Recording a video in Chromium: the fake camera, a string made by replayed hands in live play, the Record button,
 * the saved file (picture and sound, length, brightness, the string), the preview card, and interruptions.
 * TAUT_SAVE_VIDEO=<folder> keeps the videos and screenshots, to look at them.
 */
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { drawScale, videoView } from '../../src/record/layout';
import { screenSegment } from '../../src/tracking/space';
import { stringScenario } from '../helpers/synthetic';

type Pt = { x: number; y: number };
type S = { mode: string; strings: { state: string; a: Pt; b: Pt }[]; source: { width: number; height: number; mirrored: boolean } };
type Info = { phase: string; format: { extension: string } | null; costMs: number; frames: number; size: { width: number; height: number } | null; bytes: number };
type Api = { __taut: { state(): S; video(): Info; playHands(f: unknown): void; pluckAll(): void } };
const state = (page: Page) => page.evaluate(() => (window as unknown as Api).__taut.state());
const video = (page: Page) => page.evaluate(() => (window as unknown as Api).__taut.video());

const keep = process.env.TAUT_SAVE_VIDEO;
if (keep) mkdirSync(keep, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (keep) await page.screenshot({ path: `${keep}/${name}.png` });
};

async function live(page: Page, tier = 'high'): Promise<void> {
  await page.goto(`./?dev=1&tier=${tier}`);
  await expect(page.locator('#video-button')).toBeHidden();
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  await expect(page.getByRole('button', { name: 'Record', exact: true })).toBeVisible();
}

/** Makes one string with replayed hands; the scenario ends with a flick through it. */
async function makeString(page: Page): Promise<void> {
  const frames = stringScenario();
  // A slow machine can miss the short pinch between two frames: then the hands play again.
  await expect(async () => {
    await page.evaluate((f) => (window as unknown as Api).__taut.playHands(f), frames as unknown);
    await expect.poll(async () => (await state(page)).strings.filter((s) => s.state === 'pinned').length, { timeout: 6_000 }).toBe(1);
  }).toPass({ timeout: 30_000 });
}

const boxOf = async (page: Page, sel: string) => (await page.locator(sel).first().isVisible()) ? await page.locator(sel).first().boundingBox() : null;

for (const [name, w, h, phone, scheme, tier, expected] of [
  ['upright', 390, 844, true, 'light', 'medium', { width: 1080, height: 1920 }],
  ['sideways', 844, 390, true, 'dark', 'low', { width: 1280, height: 720 }],
  ['laptop', 1440, 900, false, 'dark', 'high', { width: 1920, height: 1080 }],
] as const) {
  test(`records a string on ${name} ${w}×${h}: picture, sound, length, brightness`, { tag: '@tracker' }, async ({ browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'Chromium fake camera and phone emulation');
    test.setTimeout(120_000);
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1, colorScheme: scheme, permissions: ['camera'] });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && /security policy|record/i.test(m.text())) errors.push(m.text());
    });
    await live(page, tier);

    // The button is clear of everything else on screen.
    const overlapsNothing = async () => {
      const b = (await boxOf(page, '#video-button'))!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(w);
      expect(b.y + b.height).toBeLessThanOrEqual(h);
      expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(44);
      for (const other of ['#hud', '#palette', '#dev-panel', '#looking', '.topbar', '#debug-readout']) {
        const o = await boxOf(page, other);
        if (o) expect(b.x < o.x + o.width && o.x < b.x + b.width && b.y < o.y + o.height && o.y < b.y + b.height, `Record × ${other}`).toBe(false);
      }
    };
    await page.waitForTimeout(500);
    await shot(page, `${name}-1-ready`);
    await overlapsNothing();

    await makeString(page);
    await page.getByRole('button', { name: 'Record', exact: true }).click();
    await expect(page.locator('#video-countdown')).toHaveText('3');
    await shot(page, `${name}-2-countdown`);
    await expect(page.locator('#video-countdown')).toHaveText('1', { timeout: 5000 });
    await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible({ timeout: 5000 });
    await overlapsNothing();
    expect((await video(page)).size).toEqual(expected);
    // Flick the string again, for the sound.
    await page.evaluate((f) => (window as unknown as Api).__taut.playHands(f), stringScenario().filter((f) => f.t >= 1300).map((f) => ({ ...f, t: f.t - 1300 })) as unknown);
    await page.waitForTimeout(1500);
    await page.evaluate(() => (window as unknown as Api).__taut.pluckAll());
    await expect(page.locator('#video-button')).toContainText(/0:(0[2-9]|1\d)/, { timeout: 5000 });
    await shot(page, `${name}-3-recording`);
    await page.waitForTimeout(1000);
    // The fake camera's own brightness goes up and down by a quarter: its range over a few seconds.
    const cameraRange = { min: Infinity, max: 0 };
    for (let i = 0; i < 12; i++) {
      const l = await page.evaluate(luminance, '#camera');
      cameraRange.min = Math.min(cameraRange.min, l);
      cameraRange.max = Math.max(cameraRange.max, l);
      await page.waitForTimeout(200);
    }
    const during = await state(page);
    const rate = await video(page);
    const seconds = Number((await page.locator('#video-button').textContent())!.split(':')[1]) + 0.5;
    await page.getByRole('button', { name: 'Stop recording' }).click();

    // The preview card.
    await expect(page.locator('#video-card')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#video-card')).toContainText('Nothing is uploaded');
    await shot(page, `${name}-4-preview`);
    const card = (await page.locator('#video-card').boundingBox())!;
    expect(card.x).toBeGreaterThanOrEqual(0);
    expect(card.y).toBeGreaterThanOrEqual(0);
    expect(card.y + card.height).toBeLessThanOrEqual(h);
    for (const b of ['#video-save', '#video-discard']) await expect(page.locator(b)).toBeInViewport();

    const info = await video(page);
    console.log(`${name}: ${info.format!.extension}, ${rate.frames} frames, ${rate.costMs.toFixed(1)} ms a frame, ${(info.bytes / 1e6).toFixed(2)} MB`);
    expect(info.bytes).toBeGreaterThan(50_000);
    const meta = await page.evaluate(async () => {
      const v = document.querySelector<HTMLVideoElement>('#video-player')!;
      if (v.readyState < 1) await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true }));
      const seek = async (t: number) => {
        v.currentTime = t;
        await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
      };
      await seek(v.duration * 0.8);
      const sound = await new OfflineAudioContext(2, 48000, 48000).decodeAudioData(await (await fetch(v.src)).arrayBuffer());
      let peak = 0;
      for (const x of sound.getChannelData(0)) peak = Math.max(peak, Math.abs(x));
      return { width: v.videoWidth, height: v.videoHeight, duration: v.duration, soundSeconds: sound.duration, peak };
    });
    expect({ width: meta.width, height: meta.height }).toEqual(rate.size);
    expect(meta.duration).toBeGreaterThan(2);
    // The time on the button and the file's own length agree (the machine may be slow, so the length itself varies).
    expect(Math.abs(meta.duration - seconds)).toBeLessThan(1.5);
    expect(meta.soundSeconds).toBeGreaterThan(meta.duration * 0.7);
    expect(meta.peak).toBeGreaterThan(0.01);

    // Not darkened: the camera part of the saved picture is as bright as the camera (the screen shows about 35%).
    const size = rate.size!;
    const view = videoView(during.source, size);
    const saved = await page.evaluate(luminance, '#video-player');
    const cameraPart = await page.evaluate(partLuminance, { x: Math.max(0, view.offsetX), y: Math.max(0, view.offsetY), w: view.drawWidth, h: view.drawHeight });
    console.log(`${name}: brightness camera ${cameraRange.min.toFixed(0)} to ${cameraRange.max.toFixed(0)}, saved ${cameraPart.toFixed(0)} (whole ${saved.toFixed(0)})`);
    expect(cameraPart).toBeGreaterThan(cameraRange.min * 0.88);
    expect(cameraPart).toBeLessThan(cameraRange.max * 1.12);

    // The string is where the camera image has it: its pale core or colour beside a dark edge.
    const [a, b] = screenSegment(during.strings[0]!, during.source, view, { ...size, margin: 6 * drawScale(size) })!;
    const near = await page.evaluate(alongString, { a, b });
    expect(near.goldShare, JSON.stringify(near)).toBeGreaterThan(0.6);

    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#video-save').click()]);
    expect(download.suggestedFilename()).toMatch(/^Taut-\d{4}-\d\d-\d\d-\d{4}\.(mp4|webm)$/);
    const path = await download.path();
    expect(readFileSync(path).length).toBe(info.bytes);
    if (keep) copyFileSync(path, `${keep}/${name}.${info.format!.extension}`);
    // Saved, so it closes at once; play goes on.
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('#video-card')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Record', exact: true })).toBeEnabled();
    // The string is still there (on a slow machine the pinch may have been played twice, making two).
    expect((await state(page)).strings.filter((s) => s.state === 'pinned').length).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    await ctx.close();
  });
}

test('cancel, a recording cut short by the camera, a hidden page, and Discard asking once more', { tag: '@tracker' }, async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium fake camera');
  test.setTimeout(120_000);
  await live(page);
  const button = page.locator('#video-button');
  // Cancel while counting down.
  await button.click();
  await page.getByRole('button', { name: 'Cancel recording' }).click();
  await expect(page.locator('#video-countdown')).toBeHidden();
  expect((await video(page)).phase).toBe('idle');
  await expect(page.locator('.video-canvas')).toHaveCount(0);

  // The page is hidden while recording: what was recorded is kept.
  await button.click();
  await expect(button).toContainText(/0:0[1-9]/, { timeout: 10_000 });
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    delete (document as unknown as Record<string, unknown>).visibilityState;
  });
  await expect(page.locator('#video-card')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#video-note')).toHaveText('Recording stopped when you left the page.');
  // Discard asks again; Escape counts as Discard.
  await page.locator('#video-discard').click();
  await expect(page.locator('#video-discard')).toHaveText('Press again to discard');
  await expect(page.locator('#video-card')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#video-card')).toBeHidden();
  await expect(page.locator('.video-canvas')).toHaveCount(0);

  // The camera stops while recording, with the hands' lines on.
  await page.evaluate(() => localStorage.setItem('taut.videoHands', '1'));
  await button.click();
  await expect(button).toContainText(/0:0[1-9]/, { timeout: 10_000 });
  await page.evaluate(() => {
    const t = (document.querySelector<HTMLVideoElement>('#camera')!.srcObject as MediaStream).getVideoTracks()[0]!;
    t.stop();
    t.dispatchEvent(new Event('ended'));
  });
  await expect(page.locator('#video-card')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#video-note')).toHaveText('Recording stopped because play stopped.');
  await expect(button).toBeHidden();
  expect((await video(page)).bytes).toBeGreaterThan(10_000);
});

test('the phone turns while recording: the video keeps its size and plays; Share gets the file', { tag: '@tracker' }, async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium fake camera and phone emulation');
  test.setTimeout(120_000);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, permissions: ['camera'] });
  const page = await ctx.newPage();
  // Linux has no share sheet: a stand-in that keeps what it is given (and, the first time, is closed without sharing).
  await page.addInitScript(() => {
    const w = window as unknown as { __shared: { name: string; type: string; size: number }[]; __tries: number };
    w.__shared = [];
    w.__tries = 0;
    Object.assign(navigator, {
      canShare: (d: { files?: File[] }) => !!d.files?.length,
      share: async (d: { files: File[] }) => {
        if (w.__tries++ === 0) throw new DOMException('closed', 'AbortError');
        w.__shared.push(...d.files.map((f) => ({ name: f.name, type: f.type, size: f.size })));
      },
    });
  });
  await live(page, 'medium');
  const button = page.locator('#video-button');
  await button.click();
  await expect(button).toContainText(/0:0[1-9]/, { timeout: 10_000 });
  await page.setViewportSize({ width: 844, height: 390 });
  // 1280×720, or 640×480 where the machine is too slow for that.
  await expect.poll(async () => { const { width, height } = (await state(page)).source; return width > height; }, { timeout: 10_000 }).toBe(true);
  await page.waitForTimeout(3000);
  expect((await video(page)).size).toEqual({ width: 1080, height: 1920 });
  await shot(page, 'turned-recording');
  await button.click();
  await expect(page.locator('#video-card')).toBeVisible({ timeout: 15_000 });
  const meta = await page.evaluate(async () => {
    const v = document.querySelector<HTMLVideoElement>('#video-player')!;
    if (v.readyState < 1) await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true }));
    v.currentTime = v.duration - 0.3;
    await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
    return { width: v.videoWidth, height: v.videoHeight, duration: v.duration, error: v.error?.message ?? null };
  });
  expect(meta).toEqual(expect.objectContaining({ width: 1080, height: 1920, error: null }));
  expect(meta.duration).toBeGreaterThan(2);
  // The last picture: the sideways image fits across, with bands above and below it.
  const last = await page.evaluate(partLuminance, { x: 0, y: 1920 / 2 - 300, w: 1080, h: 600 });
  const band = await page.evaluate(partLuminance, { x: 200, y: 420, w: 600, h: 60 });
  expect(last).toBeGreaterThan(70);
  expect(band).toBeLessThan(40);
  await shot(page, 'turned-preview');

  const share = page.getByRole('button', { name: 'Share' });
  await share.click();
  await expect(page.locator('#video-discard')).toHaveText('Discard'); // closed without sharing: not kept
  await share.click();
  await expect(page.locator('#video-discard')).toHaveText('Done');
  const shared = await page.evaluate(() => (window as unknown as { __shared: { name: string; type: string; size: number }[] }).__shared);
  expect(shared).toHaveLength(1);
  expect(shared[0]!.name).toMatch(/^Taut-.*\.(mp4|webm)$/);
  expect(shared[0]!.type).toMatch(/^video\/(mp4|webm)$/);
  expect(shared[0]!.size).toBe((await video(page)).bytes);
  await ctx.close();
});

test('no recording in this browser: no Record button', { tag: '@tracker' }, async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium fake camera');
  await page.addInitScript(() => Reflect.deleteProperty(window, 'MediaRecorder'));
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  await page.waitForTimeout(300);
  await expect(page.locator('#video-button')).toBeHidden();
});

// ---------- run in the page ----------

function luminance(sel: string): number {
  const v = document.querySelector<HTMLVideoElement>(sel)!;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  x.drawImage(v, 0, 0, 64, 64);
  const d = x.getImageData(0, 0, 64, 64).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
  return sum / (64 * 64);
}

function partLuminance(r: { x: number; y: number; w: number; h: number }): number {
  const v = document.querySelector<HTMLVideoElement>('#video-player')!;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d')!;
  x.drawImage(v, r.x, r.y, r.w, r.h, 0, 0, 64, 64);
  const d = x.getImageData(0, 0, 64, 64).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
  return sum / (64 * 64);
}

/** The share of points along the string with gold (Guitar) or its pale core close by (the string may be swinging). */
function alongString({ a, b }: { a: { x: number; y: number }; b: { x: number; y: number } }): { goldShare: number; samples: number[][] } {
  const v = document.querySelector<HTMLVideoElement>('#video-player')!;
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  const x = c.getContext('2d')!;
  x.drawImage(v, 0, 0);
  const samples: number[][] = [];
  let gold = 0;
  for (let i = 1; i <= 9; i++) {
    const px = Math.round(a.x + ((b.x - a.x) * i) / 10);
    const py = Math.round(a.y + ((b.y - a.y) * i) / 10);
    const d = x.getImageData(px - 2, py - 60, 5, 121).data;
    let best = [0, 0, 0];
    for (let j = 0; j < d.length; j += 4) {
      const p = [d[j]!, d[j + 1]!, d[j + 2]!];
      // Bright, red at least as strong as green, less blue: #FFC24B and #FFF8E7, not the test picture's green or white.
      if (p[0]! > 190 && p[1]! > 140 && p[0]! >= p[1]! - 4 && p[0]! - p[2]! > 25) best = p;
    }
    samples.push(best);
    if (best[0]) gold++;
  }
  return { goldShare: gold / 9, samples };
}
