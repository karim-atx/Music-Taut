/** Play by touch: no camera and no hand tracking; also the way on when the camera is blocked or missing. */
import { expect, test, type CDPSession, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
type S = { mode: string; touchPlucks: number; strings: { id: number; instrument: string; style: string; state: string; midi: number; screen: Pt[] }[] };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());
const pinned = async (page: Page) => (await state(page)).strings.filter((s) => s.state === 'pinned');

const touch = (cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', points: (Pt & { id: number })[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });

test('mouse: Play by touch, drag to draw a string, sweep across it to play it, drag it to move it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Play by touch' }).click();
  expect((await state(page)).mode).toBe('touch');
  await expect(page.locator('#start-card')).toBeHidden();
  await expect(page.locator('#touch-hint')).toContainText('Drag to pull a string');
  await expect(page.locator('#touch-hint .for-touch')).toBeHidden();
  await page.locator('#palette').getByRole('button', { name: 'Harp' }).click();
  await page.mouse.move(500, 200);
  await page.mouse.down();
  await page.mouse.move(700, 210, { steps: 5 });
  await page.mouse.move(850, 200, { steps: 5 });
  await page.mouse.up();
  const [s] = await pinned(page);
  expect(s).toMatchObject({ instrument: 'harp', style: 'single' });
  await expect(page.locator('#touch-hint')).toBeHidden();
  await expect(page.locator('#string-count')).toHaveText('1/6');
  // Settled, then swept with no button down.
  await page.waitForTimeout(400);
  await page.mouse.move(700, 120);
  await page.mouse.move(700, 300, { steps: 4 });
  await expect.poll(async () => (await state(page)).touchPlucks).toBeGreaterThan(0);
  // Dragging the string itself moves it, and makes no other.
  await page.mouse.move(675, 201);
  await page.mouse.down();
  await page.mouse.move(675, 401, { steps: 5 });
  await page.mouse.up();
  const after = await pinned(page);
  expect(after).toHaveLength(1);
  expect(after[0]!.screen[0]!.y).toBeCloseTo(400, -1);
  expect(after[0]!.midi).toBe(s!.midi);
});

test('phone: two fingers draw a string, one finger swipes it; the page does not scroll or zoom from the picture', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'touch events are sent through Chromium');
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Play by touch' }).tap();
  await expect(page.locator('#touch-hint')).toContainText('Put two fingers on the screen');
  await page.screenshot({ path: 'test-results/touch-start-390.png' });
  const cdp = await ctx.newCDPSession(page);
  await touch(cdp, 'touchStart', [{ x: 150, y: 330, id: 1 }]);
  await touch(cdp, 'touchStart', [{ x: 150, y: 330, id: 1 }, { x: 240, y: 330, id: 2 }]);
  for (let i = 1; i <= 5; i++) await touch(cdp, 'touchMove', [{ x: 150 - i * 6, y: 330, id: 1 }, { x: 240 + i * 14, y: 330, id: 2 }]);
  await page.waitForTimeout(100);
  await page.screenshot({ path: 'test-results/touch-draw-390.png' });
  await touch(cdp, 'touchEnd', []);
  const [s] = await pinned(page);
  expect(Math.min(...s!.screen.map((p) => p.x))).toBeCloseTo(120, 0);
  expect(Math.max(...s!.screen.map((p) => p.x))).toBeCloseTo(310, 0);
  await page.waitForTimeout(400);
  await touch(cdp, 'touchStart', [{ x: 200, y: 260, id: 1 }]);
  for (let i = 1; i <= 6; i++) {
    await touch(cdp, 'touchMove', [{ x: 200, y: 260 + i * 25, id: 1 }]);
    await page.waitForTimeout(16);
  }
  await touch(cdp, 'touchEnd', []);
  await expect.poll(async () => (await state(page)).touchPlucks).toBeGreaterThan(0);
  expect(await pinned(page)).toHaveLength(1);
  expect(await page.evaluate(() => [window.scrollY, window.visualViewport?.scale])).toEqual([0, 1]);
  expect(await page.locator('#stage').evaluate((e) => getComputedStyle(e).touchAction)).toBe('none');
  expect(await page.evaluate(() => getComputedStyle(document.body).touchAction)).toBe('auto');
  await ctx.close();
});

for (const [name, why] of [['NotAllowedError', 'Camera access is blocked'], ['NotFoundError', 'No camera found on this device']] as const) {
  test(`camera failure (${name}): the start card says so and offers Play by touch first`, { tag: '@tracker' }, async ({ page }) => {
    await page.addInitScript((n) => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', n));
    }, name);
    await page.goto('./?dev=1');
    await expect(page.getByRole('button', { name: 'Start camera' })).toHaveClass(/primary/);
    await page.getByRole('button', { name: 'Start camera' }).click();
    await expect(page.locator('#start-error')).toContainText(why, { timeout: 45_000 });
    const play = page.getByRole('button', { name: 'Play by touch' });
    await expect(play).toHaveClass(/primary/);
    await expect(page.getByRole('button', { name: 'Try again' })).not.toHaveClass(/primary/);
    for (const [w, h] of [[390, 844], [844, 390], [1440, 900]] as const) {
      await page.setViewportSize({ width: w, height: h });
      const card = (await page.locator('#start-card').boundingBox())!;
      expect(card.y).toBeGreaterThanOrEqual(0);
      expect(card.y + card.height).toBeLessThanOrEqual(h);
      await page.screenshot({ path: `test-results/camera-failed-${w}.png` });
    }
    await play.click();
    expect((await state(page)).mode).toBe('touch');
  });
}

test('strings drawn by touch stay when the camera is turned on, and touch still works then', { tag: '@tracker' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Play by touch' }).click();
  const draw = async (y: number) => {
    await page.mouse.move(500, y);
    await page.mouse.down();
    await page.mouse.move(800, y, { steps: 5 });
    await page.mouse.up();
  };
  await draw(200);
  const [first] = await pinned(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Play with the camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  expect(await pinned(page)).toEqual([expect.objectContaining({ id: first!.id, midi: first!.midi })]);
  await draw(300);
  expect(await pinned(page)).toHaveLength(2);
});

test('Play by touch while the camera is still starting: play stays by touch, whether the camera then comes or is refused', async ({ page }) => {
  for (const ok of [true, false]) {
    await page.addInitScript((allow) => {
      const md = navigator.mediaDevices;
      const real = MediaDevices.prototype.getUserMedia.bind(md);
      md.getUserMedia = async (c) => {
        await new Promise((r) => setTimeout(r, 1500));
        if (!allow) throw new DOMException('no', 'NotAllowedError');
        return real(c);
      };
    }, ok);
    await page.goto('./?dev=1');
    await page.getByRole('button', { name: 'Start camera' }).click();
    await page.getByRole('button', { name: 'Play by touch' }).click();
    await page.waitForTimeout(2500);
    expect((await state(page)).mode).toBe('touch');
    await page.mouse.move(500, 300);
    await page.mouse.down();
    await page.mouse.move(800, 310, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await pinned(page)).length).toBe(1);
  }
});
