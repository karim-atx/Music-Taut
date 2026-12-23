/** Editing strings on screen: the menu, moving, re-tuning and deleting by drag, with the mouse and with a finger. */
import { expect, test, type Page } from '@playwright/test';
import { fixtureText } from '../helpers/fixtures';
import { recording, stringScenario } from '../helpers/synthetic';
import type { LandmarkFrame } from '../../src/tracking/types';

type Pt = { x: number; y: number };
type Str = { id: number; instrument: string; style: string; midi: number; state: string; screen: Pt[] };
type S = { trackerReady: boolean; mode: string; selectedString: number | null; strings: Str[] };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());
const pinned = async (page: Page) => (await state(page)).strings.filter((s) => s.state === 'pinned');
const mid = (s: Str): Pt => ({ x: (s.screen[0]!.x + s.screen[1]!.x) / 2, y: (s.screen[0]!.y + s.screen[1]!.y) / 2 });

/** One pinned string, then nothing for a long time (the replay would loop). */
async function oneString(page: Page): Promise<Str> {
  const frames: LandmarkFrame[] = stringScenario().filter((f) => f.t < 1390);
  for (let t = 1400; t < 60_000; t += 100) frames.push({ t, hands: [] });
  await page.goto('./?dev=1');
  await expect.poll(async () => (await state(page)).trackerReady, { timeout: 40_000 }).toBe(true);
  await page.locator('#load-input').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recording(frames))) });
  await expect.poll(async () => (await pinned(page)).length, { timeout: 10_000 }).toBe(1);
  // The string's hands are gone and it stands still.
  await page.waitForTimeout(500);
  return (await pinned(page))[0]!;
}

async function drag(page: Page, from: Pt, to: Pt, release = true): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  if (release) await page.mouse.up();
}

test('the string menu: beside the string, changes its style and instrument, deletes it', { tag: '@tracker' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const s = await oneString(page);
  const menu = page.locator('#string-menu');
  await expect(menu).toBeHidden();
  await page.mouse.click(mid(s).x, mid(s).y);
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button')).toHaveText(['Mute', 'Style', 'Instrument', 'Delete']);
  const box = (await menu.boundingBox())!;
  expect(mid(s).y < box.y || mid(s).y > box.y + box.height || mid(s).x < box.x || mid(s).x > box.x + box.width).toBe(true);
  await menu.getByRole('button', { name: 'Style' }).click();
  await menu.getByRole('button', { name: 'Chord' }).click();
  await menu.getByRole('button', { name: 'Instrument' }).click();
  await menu.getByRole('button', { name: 'Harp' }).click();
  expect((await pinned(page))[0]).toMatchObject({ id: s.id, style: 'chord', instrument: 'harp', midi: s.midi });
  await menu.getByRole('button', { name: 'Mute' }).click();
  expect(await pinned(page)).toHaveLength(1);
  // A tap elsewhere closes it.
  await page.mouse.click(640, 640);
  await expect(menu).toBeHidden();
  await page.mouse.click(mid(s).x, mid(s).y);
  await menu.getByRole('button', { name: 'Delete' }).click();
  await expect.poll(async () => (await pinned(page)).length).toBe(0);
  await expect(menu).toBeHidden();
});

test('dragging: the middle moves it, an end re-tunes it, off the edge deletes it and says so', { tag: '@tracker' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const s = await oneString(page);
  await drag(page, mid(s), { x: mid(s).x + 60, y: mid(s).y - 90 });
  const moved = (await pinned(page))[0]!;
  expect(mid(moved).x).toBeCloseTo(mid(s).x + 60, 0);
  expect(mid(moved).y).toBeCloseTo(mid(s).y - 90, 0);
  expect(moved.midi).toBe(s.midi);
  // The end further from the middle of the screen's right, pulled right: shorter or longer, the note changes.
  const right = moved.screen[0]!.x > moved.screen[1]!.x ? moved.screen[0]! : moved.screen[1]!;
  await drag(page, right, { x: right.x + 200, y: right.y });
  const tuned = (await pinned(page))[0]!;
  expect(tuned.midi).toBeLessThan(s.midi);
  // Off the edge: the message says what letting go does.
  await drag(page, mid(tuned), { x: 640, y: 400 }, false);
  await expect(page.locator('#drag-hint')).toHaveText('Drag off the edge to delete');
  await page.mouse.move(640, 719, { steps: 4 });
  await expect(page.locator('#drag-hint')).toHaveText('Let go to delete');
  await page.mouse.up();
  await expect(page.locator('#drag-hint')).toBeHidden();
  await expect.poll(async () => (await pinned(page)).length).toBe(0);
});

test('Undo: brings back a cleared string and takes back the changes before it, then switches off', { tag: '@tracker' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const s = await oneString(page);
  const undo = page.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeEnabled();
  await drag(page, mid(s), { x: mid(s).x, y: mid(s).y - 80 });
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect.poll(async () => (await pinned(page)).length).toBe(0);
  await undo.click();
  expect(mid((await pinned(page))[0]!).y).toBeCloseTo(mid(s).y - 80, 0);
  await page.keyboard.press('Control+z');
  expect(mid((await pinned(page))[0]!).y).toBeCloseTo(mid(s).y, 0);
  await undo.click();
  expect(await pinned(page)).toHaveLength(0);
  await expect(undo).toBeDisabled();
});

test('hand tools: off at first, switched on in More, remembered', { tag: '@tracker' }, async ({ page }) => {
  await page.goto('./?dev=1');
  const tools = () => page.evaluate(() => (window as unknown as { __taut: { state(): { handTools: boolean; trackerReady: boolean } } }).__taut.state());
  await expect.poll(async () => (await tools()).trackerReady, { timeout: 40_000 }).toBe(true);
  expect((await tools()).handTools).toBe(false);
  await page.locator('#load-input').setInputFiles({ name: 'f.json', mimeType: 'application/json', buffer: Buffer.from(fixtureText('recordings/fist-palm')) });
  await expect.poll(async () => (await state(page)).mode).toBe('replay');
  await page.getByRole('button', { name: 'More controls' }).click();
  const button = page.getByRole('button', { name: /^Hand tools/ });
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect.poll(async () => (await tools()).handTools).toBe(true);
});

for (const [w, h] of [[390, 844], [844, 390]] as const) {
  test(`phone ${w}×${h}: a finger opens the menu, clear of the string and the controls`, { tag: '@tracker' }, async ({ browser, browserName }) => {
    test.skip(browserName !== 'chromium', 'phone emulation (isMobile) is Chromium only');
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const s = await oneString(page);
    await page.touchscreen.tap(mid(s).x, mid(s).y + 10);
    const menu = page.locator('#string-menu');
    await expect(menu).toBeVisible();
    for (const view of ['', 'Style', 'Instrument']) {
      if (view === 'Instrument') await menu.getByRole('button', { name: 'Back' }).tap();
      if (view) await menu.getByRole('button', { name: view }).tap();
      await page.waitForTimeout(150);
      const m = (await menu.boundingBox())!;
      expect(m.x).toBeGreaterThanOrEqual(0);
      expect(m.x + m.width).toBeLessThanOrEqual(w);
      expect(m.y).toBeGreaterThanOrEqual(0);
      expect(m.y + m.height).toBeLessThanOrEqual(h);
      for (let k = 0; k <= 1; k += 0.05) {
        const x = s.screen[0]!.x + (s.screen[1]!.x - s.screen[0]!.x) * k;
        const y = s.screen[0]!.y + (s.screen[1]!.y - s.screen[0]!.y) * k;
        expect(x > m.x && x < m.x + m.width && y > m.y && y < m.y + m.height, `${view} covers the string`).toBe(false);
      }
      for (const b of await menu.getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: `test-results/string-menu-${w}-${view || 'main'}.png` });
    }
    await ctx.close();
  });
}
