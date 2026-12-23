/**
 * Choosing a playing style on screen: by tap and by pointing, remembered, on new strings, and clear of the other
 * controls on phones. Replayed synthetic hands.
 */
import { expect, test, type Page } from '@playwright/test';
import type { LandmarkFrame } from '../../src/tracking/types';
import { LM } from '../../src/tracking/types';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { fixtureText } from '../helpers/fixtures';
import { otherHand, placed, recording, stringScenario } from '../helpers/synthetic';

type S = { trackerReady: boolean; mode: string; style: string; view: { x: number; y: number; width: number; height: number }; strings: { style: string; state: string; swing: number }[] };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());

async function replay(page: Page, frames: LandmarkFrame[]): Promise<void> {
  await page.goto('./?dev=1');
  await expect.poll(async () => (await state(page)).trackerReady, { timeout: 40_000 }).toBe(true);
  await page.locator('#load-input').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recording(frames))) });
  await expect.poll(async () => (await state(page)).mode).toBe('replay');
}

const button = (page: Page) => page.getByRole('button', { name: /^Playing style:/ });

test('tap: the seven styles open, the chosen one goes on new strings and is remembered', { tag: '@tracker' }, async ({ page }) => {
  await replay(page, stringScenario());
  await expect(button(page)).toHaveAttribute('aria-label', /Single/);
  await expect(page.locator('#style-list')).toBeHidden();
  await button(page).click();
  await expect(page.locator('#style-list button')).toHaveCount(7);
  await page.locator('#style-list').getByRole('button', { name: /Tremolo/ }).click();
  await expect(page.locator('#style-list')).toBeHidden();
  await expect(button(page)).toHaveAttribute('aria-label', /Tremolo/);
  // The replay loops: the next string it makes is a tremolo.
  await expect.poll(async () => (await state(page)).strings.some((s) => s.style === 'tremolo' && s.state === 'pinned'), { timeout: 10_000 }).toBe(true);
  // A tap elsewhere and Escape close the list.
  await button(page).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#style-list')).toBeHidden();
  await page.reload();
  await expect.poll(async () => (await state(page)).style).toBe('tremolo');
});

test('a drone string keeps moving for as long as it sounds', { tag: '@tracker' }, async ({ page }) => {
  // One string, flicked once, then nothing for a long time.
  const frames = stringScenario();
  for (let t = 2500; t < 60_000; t += 100) frames.push({ t, hands: [] });
  await page.goto('./?dev=1');
  await expect.poll(async () => (await state(page)).trackerReady, { timeout: 40_000 }).toBe(true);
  await page.locator('#load-input').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recording([{ t: 0, hands: [] }, { t: 1000, hands: [] }]))) });
  // Choosing it with a tap also lets the sound start.
  await button(page).click();
  await page.locator('#style-list').getByRole('button', { name: /Drone/ }).click();
  await page.locator('#load-input').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recording(frames))) });
  await expect.poll(async () => (await state(page)).strings[0]?.state, { timeout: 10_000 }).toBe('pinned');
  // (After a few seconds without hands the player counts as gone, which stops it.)
  await expect.poll(async () => (await state(page)).strings[0]!.swing, { timeout: 5000 }).toBeGreaterThan(0.28);
  await page.waitForTimeout(1500);
  expect((await state(page)).strings[0]!.swing).toBeGreaterThan(0.28);
  await expect.poll(async () => (await state(page)).strings[0]!.swing, { timeout: 10_000 }).toBeLessThan(0.02);
});

test('pointing at the style button opens it, and pointing at a style chooses it', { tag: '@tracker' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  // A real pointing hand (flick-fast.json), its fingertip held still wherever the test puts it.
  const pointing = JSON.parse(fixtureText('recordings/flick-fast')) as { frames: LandmarkFrame[] };
  const play = new PlayPipeline(() => ({ width: 640, height: 480 }));
  // Turned the other way round, so at the right edge of the screen the rest of the hand is in the picture.
  const hand = otherHand(pointing.frames.find((f) => {
    const out = play.frame({ t: f.t, hands: f.hands, poses: null, size: { width: 640, height: 480 }, mirrored: true, screen: null });
    return f.hands.length === 1 && out.hands[0]?.pinch.pointing;
  })!.hands[0]!);
  await replay(page, [{ t: 0, hands: [] }, { t: 1000, hands: [] }]);
  const at = async (selector: string): Promise<LandmarkFrame[]> => {
    const b = (await page.locator(selector).boundingBox())!;
    const v = (await state(page)).view;
    // Screen to image: the view is mirrored.
    const x = 1 - (b.x + b.width / 2 - v.x) / v.width;
    const y = (b.y + b.height / 2 - v.y) / v.height;
    const tip = hand.landmarks[LM.INDEX_TIP]!;
    const wrist = hand.landmarks[LM.WRIST]!;
    const h = placed(hand, x + (wrist.x - tip.x) * 0.6, y + (wrist.y - tip.y) * 0.6, 0.6);
    return Array.from({ length: 200 }, (_, i) => ({ t: i * 33, hands: [h] }));
  };
  const load = async (frames: LandmarkFrame[]) =>
    page.locator('#load-input').setInputFiles({ name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recording(frames))) });
  await load(await at('#style-button'));
  await expect(page.locator('#style-list')).toBeVisible({ timeout: 6000 });
  await load(await at('#style-list button[data-style="double"]'));
  await expect.poll(async () => (await state(page)).style, { timeout: 6000 }).toBe('double');
  await expect(page.locator('#style-list')).toBeHidden();
});

for (const [w, h] of [[390, 844], [844, 390], [1440, 900]] as const) {
  test(`the style list fits and covers no other control at ${w}×${h}`, { tag: '@tracker' }, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await replay(page, stringScenario());
    const boxes = (sel: string) => page.locator(sel).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
    await button(page).click();
    const mine = await boxes('#style-picker button:visible');
    expect(mine).toHaveLength(8);
    const others = await boxes('#palette button:visible, #hud button:visible, #hud output:visible, .topbar');
    for (const b of mine) {
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.top).toBeGreaterThanOrEqual(0);
      expect(b.right).toBeLessThanOrEqual(w);
      expect(b.bottom).toBeLessThanOrEqual(h);
      expect(b.height).toBeGreaterThanOrEqual(40);
      for (const o of others) expect(b.right <= o.left || b.left >= o.right || b.bottom <= o.top || b.top >= o.bottom, `${JSON.stringify(b)} × ${JSON.stringify(o)}`).toBe(true);
    }
  });
}
