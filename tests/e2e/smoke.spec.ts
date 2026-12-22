import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const FIXTURE = fileURLToPath(new URL('../fixtures/synthetic-two-hands.json', import.meta.url));

interface TautState {
  mode: string;
  hands: number;
  detectedHands: number;
  source: { width: number; height: number; mirrored: boolean } | null;
  fps: number;
  cameraFps: number;
  delegate: string | null;
  thread: string | null;
  replayFrameIndex: number;
  cameraFpsHint: boolean;
  rejected: number;
  cameraSettings: { width?: number; height?: number; frameRate?: number } | null;
  oneEuro: { image: { minCutoff: number; beta: number }; world: { minCutoff: number; beta: number } };
}

function tautState(page: Page): Promise<TautState> {
  return page.evaluate(() => (window as unknown as { __taut: { state(): TautState } }).__taut.state());
}

/** Fails the test if the page talks to any server other than the app's own. */
function watchForeignRequests(page: Page, baseURL: string): string[] {
  const origin = new URL(baseURL).origin;
  const foreign: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (/^(data|blob):/.test(url)) return;
    if (new URL(url).origin !== origin) foreign.push(url);
  });
  return foreign;
}

test('home page loads with the start button and a strict content security policy', async ({ page }) => {
  await page.goto('./');
  await expect(page).toHaveTitle(/Taut/);
  await expect(page.getByRole('button', { name: 'Start camera' })).toBeVisible();
  // Dev tools are hidden without ?dev.
  await expect(page.getByRole('complementary', { name: 'Developer tools' })).toBeHidden();
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(policy).toContain("connect-src 'self'");
  expect(policy).not.toContain('googleapis');
});

test('no WebGL: the start card says so at once, and Start does not wait for hand tracking', async ({ page }) => {
  // MediaPipe reads every image through WebGL, even on the CPU: without it hand tracking can never start. Happens when
  // the browser's hardware acceleration or WebGL is off, or its graphics driver is blocked (and on CI's Firefox).
  await page.addInitScript(() => {
    for (const C of [HTMLCanvasElement, typeof OffscreenCanvas === 'function' ? OffscreenCanvas : null]) {
      if (!C) continue;
      const get = C.prototype.getContext as (this: unknown, kind: string, ...rest: unknown[]) => unknown;
      C.prototype.getContext = function (this: unknown, kind: string, ...rest: unknown[]) {
        return /webgl/i.test(kind) ? null : get.call(this, kind, ...rest);
      } as typeof C.prototype.getContext;
    }
  });
  await page.goto('./?dev=1');
  const error = page.locator('#start-error');
  // At once: no model is loaded, so there is nothing to wait for.
  await expect(error).toBeVisible({ timeout: 5_000 });
  await expect(error).toContainText('Hand tracking needs WebGL');
  await expect(error).toContainText('hardware acceleration');
  const s = await page.evaluate(() => (window as unknown as { __taut: { state(): { trackerReady: boolean; trackerError: string | null } } }).__taut.state());
  expect(s.trackerReady).toBe(false);
  expect(s.trackerError).toContain('WebGL');
  // Start says the same and stays on the start card, ready to try again.
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 5_000 });
  await expect(error).toContainText('Hand tracking needs WebGL');
  expect((await tautState(page)).mode).toBe('idle');
});

test('replays a landmark recording and draws both hands', async ({ page, baseURL }) => {
  const foreign = watchForeignRequests(page, baseURL!);
  await page.goto('./?dev');
  await expect(page.getByRole('complementary', { name: 'Developer tools' })).toBeVisible();

  await page.locator('#load-input').setInputFiles(FIXTURE);
  await expect(page.locator('#dev-status')).toContainText('Replaying synthetic-two-hands.json: 15 frames');

  // In a full parallel run the live-camera tests share software WebGL with this page, which then draws at 0–1 fps
  // for several seconds (no main-thread long tasks): the hands arrive, just later.
  await expect.poll(async () => (await tautState(page)).hands, { timeout: 20_000 }).toBe(2);
  const s = await tautState(page);
  expect(s.mode).toBe('replay');
  // The replay uses the recording's own camera size and mirroring.
  expect(s.source).toEqual({ width: 1280, height: 720, mirrored: true, frameRate: 30 });
  await expect.poll(async () => (await tautState(page)).replayFrameIndex, { timeout: 20_000 }).toBeGreaterThan(3);
  expect(foreign).toEqual([]);
});

async function startLive(page: Page, url: string): Promise<string[]> {
  const cspViolations: string[] = [];
  page.on('console', (msg) => {
    if (/Content Security Policy/i.test(msg.text())) cspViolations.push(msg.text());
  });
  await page.goto(url);
  await page.getByRole('button', { name: 'Start camera' }).click();
  // Model + wasm load from this site, then detection runs on camera frames.
  await expect.poll(async () => (await tautState(page)).mode, { timeout: 45_000 }).toBe('live');
  await expect.poll(async () => (await tautState(page)).fps, { timeout: 15_000 }).toBeGreaterThan(0);
  return cspViolations;
}

test('starts the (fake) camera and runs hand tracking on it', { tag: '@tracker' }, async ({ page, baseURL }) => {
  const foreign = watchForeignRequests(page, baseURL!);
  const cspViolations = await startLive(page, './?dev');
  const s = await tautState(page);
  // Detection runs in the Web Worker, not on the main thread.
  expect(s.thread).toBe('worker');
  expect(['GPU', 'CPU']).toContain(s.delegate);
  expect(s.source?.mirrored).toBe(true);
  expect(s.source?.width).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: 'Record landmarks' })).toBeEnabled();
  await expect(page.locator('#debug-readout')).toContainText(
    /LIVE · cam \d+ fps · processed \d+ fps · detect \d+\.\d ms · lag \d+\.\d ms · render \d+\.\d ms · hands \d.* · rejected \d+ · lost fast \d+ · \d+×\d+/,
  );
  await expect(page.locator('#debug-readout')).toContainText(/(GPU|CPU) worker$/);

  expect(foreign).toEqual([]);
  // Only the blocked MediaPipe usage logger may show up as a CSP report.
  expect(cspViolations.filter((v) => !v.includes('odml.pa.googleapis.com'))).toEqual([]);
});

test('?detect=main runs hand tracking on the main thread instead', { tag: '@tracker' }, async ({ page }) => {
  await startLive(page, './?dev&detect=main');
  expect((await tautState(page)).thread).toBe('main');
  await expect(page.locator('#debug-readout')).toContainText(/(GPU|CPU) main$/);
});

test('the D key shows and hides the debug readout on the live build, without ?dev', async ({ page }) => {
  await page.goto('./');
  const readout = page.locator('#debug-readout');
  await expect(readout).toBeHidden();
  await page.keyboard.press('d');
  await expect(readout).toBeVisible();
  await expect(readout).toContainText(/IDLE · processed \d+ fps · detect/);
  await page.keyboard.press('d');
  await expect(readout).toBeHidden();
});

test('?dev=1 shows the readout, and it fills in fps, detect time, GPU/CPU and worker/main', { tag: '@tracker' }, async ({ page }) => {
  await startLive(page, './?dev=1');
  await expect(page.locator('#debug-readout')).toBeVisible();
  await expect(page.locator('#debug-readout')).toContainText(
    /LIVE · cam \d+ fps · processed \d+ fps · detect \d+\.\d ms.*render .*rejected \d+ · lost fast \d+ · \d+×\d+.*(GPU|CPU) (worker|main)$/,
  );
});

test('the lower confidence thresholds do not invent hands: the fake camera shows none', { tag: '@tracker' }, async ({ page }) => {
  // Chromium's fake camera shows a moving test pattern with no hands in it.
  await startLive(page, './?dev');
  const seen: number[] = [];
  for (let i = 0; i < 20; i++) {
    seen.push((await tautState(page)).detectedHands);
    await page.waitForTimeout(150);
  }
  expect(seen.every((n) => n === 0)).toBe(true);
  await expect(page.locator('#distance-hint')).toBeHidden();
});

test('?dev=1 has One Euro sliders that change the filter live, and frames reach the worker without errors', { tag: '@tracker' }, async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'warning' || msg.type() === 'error') warnings.push(msg.text());
  });
  // The tier fixed at high: on a slow test machine the low tier would set beta 30 itself.
  await startLive(page, './?dev=1&tier=high');
  const s = await tautState(page);
  expect(s.cameraSettings?.width).toBeGreaterThan(0);
  // The slow-camera hint follows the frames the camera delivers: none at full speed. Under a loaded test machine
  // the fake camera itself drops to 2–10 fps, and then the hint is right to show.
  if (s.cameraFps >= 15) expect(s.cameraFpsHint).toBe(false);
  expect(s.rejected).toBe(0);

  // The sliders sit in a collapsed section so the panel stays small on phones.
  await page.getByText('Smoothing (One Euro filter)').click();
  const beta = page.getByRole('slider', { name: /Image beta/ });
  await expect(beta).toHaveValue(String(s.oneEuro.image.beta));
  await beta.fill('30');
  await expect.poll(async () => (await tautState(page)).oneEuro.image.beta).toBe(30);
  await expect(page.locator('output[data-for="image.beta"]')).toHaveText('30');

  // Detection keeps running after the change, with no VideoFrame or detection errors.
  const before = (await tautState(page)).fps;
  expect(before).toBeGreaterThan(0);
  expect(warnings.filter((w) => /VideoFrame|detection failed/i.test(w))).toEqual([]);
});
