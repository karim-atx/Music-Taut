/**
 * Pinch tools in the browser: the pinch ring and pulse during play, the
 * dev score bars and orientation readout, and the guided pinch test
 * (run fast), whose file must replay with the normal replayer.
 */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { parseRecording } from '../../src/dev/recordingFormat';
import { PINCH_TEST_STEPS } from '../../src/dev/pinchTest';
import { recording, stringScenario } from '../helpers/synthetic';

type Api = { __taut: { state(): Record<string, unknown> & { pinchFeedback: { ringsSeen: number; pulsesSeen: number }; pinches: { finger: string | null; orientation: string }[]; trackerReady: boolean; mode: string; pinchTestRunning: boolean }; pinchTestSpeed(s: number): void } };
const state = (page: Page) => page.evaluate(() => (window as unknown as Api).__taut.state());

test('during play: a ring fills as a pinch builds, then a pulse when it triggers', { tag: '@tracker' }, async ({ page }) => {
  await page.goto('./?dev');
  await expect.poll(async () => (await state(page)).trackerReady, { timeout: 30_000 }).toBe(true);
  await page.locator('#load-input').setInputFiles({ name: 'string.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(recording(stringScenario()))) });
  await expect.poll(async () => (await state(page)).pinchFeedback.pulsesSeen, { timeout: 5000 }).toBeGreaterThan(0);
  const s = await state(page);
  expect(s.pinchFeedback.ringsSeen).toBeGreaterThan(0);
  // The dev readout shows each hand's orientation.
  await expect(page.locator('#debug-readout')).toContainText(/orient A (palm|side|back) [+-]\d\.\d\d/);
  // The dev score bars are drawn.
  await expect(page.locator('#pinch-bars')).toBeVisible();
});

test('pinch test: guided steps with a countdown, then a labelled recording that replays', { tag: '@tracker' }, async ({ page }) => {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  const button = page.getByRole('button', { name: 'Pinch test', exact: true });
  await expect(button).toBeEnabled();

  // Run it 10× faster than real time (about 18 s).
  await page.evaluate(() => (window as unknown as Api).__taut.pinchTestSpeed(10));
  const download = page.waitForEvent('download', { timeout: 45_000 });
  await button.click();
  const card = page.getByRole('region', { name: 'Pinch test' });
  await expect(card).toBeVisible();
  // At 10× each card lasts a fraction of a second: check the card's parts, not one particular step.
  await expect(card).toContainText(new RegExp(`[Ss]tep \\d+ of ${PINCH_TEST_STEPS.length}`));
  await expect(card.getByRole('heading')).toHaveText(/Pinch test|Pinch \w+ now and hold|Open hand|Release|hand|Move your hands/);
  await expect(card.locator('#pt-seconds')).toHaveText(/^\d+$/);
  // The dev panel and controls step aside while it runs.
  await expect(page.locator('#dev-panel')).toBeHidden();

  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^taut-pinch-test-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
  const rec = parseRecording(JSON.parse(readFileSync((await file.path())!, 'utf8')));
  expect(rec.pinchTest?.steps).toHaveLength(PINCH_TEST_STEPS.length);
  expect(rec.frames.length).toBeGreaterThan(0);
  expect(rec.frames.every((f) => f.label)).toBe(true);
  // Labels follow the schedule: each frame's label is the step running at its time.
  for (const f of rec.frames) {
    const step = rec.pinchTest!.steps[f.label!.step]!;
    // (A frame captured just before Start can arrive just after it: it belongs to the intro.)
    if (f.label!.step > 0) expect(f.t).toBeGreaterThanOrEqual(step.startMs - 1);
    expect(f.t).toBeLessThanOrEqual(step.endMs + 1);
  }
  await expect(card).toBeHidden();
  await expect(page.locator('#dev-status')).toContainText('Saved taut-pinch-test-');

  // It replays with the normal replayer.
  await page.locator('#load-input').setInputFiles({ name: 'pinch-test.json', mimeType: 'application/json', buffer: readFileSync((await file.path())!) });
  await expect(page.locator('#dev-status')).toContainText('Replaying pinch-test.json');
  expect((await state(page)).mode).toBe('replay');
});

test('pinch test: Stop ends it without saving', { tag: '@tracker' }, async ({ page }) => {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  await page.getByRole('button', { name: 'Pinch test', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Pinch test' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop test' }).click();
  await expect(page.getByRole('region', { name: 'Pinch test' })).toBeHidden();
  await expect(page.locator('#dev-status')).toHaveText('Pinch test stopped; nothing saved.');
  await expect(page.locator('#dev-panel')).toBeVisible();
});

for (const [w, h, name] of [
  [390, 844, 'portrait'],
  [844, 390, 'landscape'],
] as const) {
  test.describe(`pinch test card on a phone, ${name}`, () => {
    test.use({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    test('fits on screen and does not cover the readout', { tag: '@tracker' }, async ({ page }) => {
      await page.goto('./?dev=1');
      await page.getByRole('button', { name: 'Start camera' }).click();
      await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
      // Open the folded dev panel and start the test.
      await page.locator('#dev-details > summary').click();
      await page.getByRole('button', { name: 'Pinch test', exact: true }).click();
      const card = page.getByRole('region', { name: 'Pinch test' });
      await expect(card).toBeVisible();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `test-results/pinch-test-${name}.png` });
      const c = (await card.boundingBox())!;
      const r = (await page.locator('#debug-readout').boundingBox())!;
      const t = (await page.locator('.topbar').boundingBox())!;
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.y + c.height).toBeLessThanOrEqual(h);
      expect(c.x + c.width).toBeLessThanOrEqual(w);
      for (const b of [r, t]) expect(c.y >= b.y + b.height || c.y + c.height <= b.y, 'card overlaps the top').toBe(true);
      await page.getByRole('button', { name: 'Stop test' }).click();
    });
  });
}
