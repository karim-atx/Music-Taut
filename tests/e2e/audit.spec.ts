/**
 * Recognition audit tools in the browser:
 * - live vs replay parity: a session played in the browser with the
 *   decision log on replays in Node (the offline pipeline) to exactly the
 *   same decisions;
 * - "Wrong instrument?" labels the last string in the log;
 * - the instrument picker: tap a chip, then every string is that instrument;
 * - tapping a string's tag changes its instrument.
 */
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { compareDecisions, parityReport, replayDecisions } from '../../src/dev/decisionLog';
import { parseRecording } from '../../src/dev/recordingFormat';
import { recording, stringScenario } from '../helpers/synthetic';

type S = {
  trackerReady: boolean;
  mode: string;
  recording: boolean;
  picker: string | null;
  paletteShown: boolean;
  strings: { id: number; instrument: string; chosenBy: string; state: string }[];
  stringTags: { id: number; x: number; y: number }[];
  lastCreated: { id: number } | null;
};
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());

async function ready(page: Page): Promise<void> {
  await page.goto('./?dev=1');
  await expect.poll(async () => (await state(page)).trackerReady, { timeout: 30_000 }).toBe(true);
}

const load = (page: Page, name: string, json: string) =>
  page.locator('#load-input').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(json) });

test('a session logged in the browser replays offline to exactly the same decisions; Wrong instrument is logged', async ({ page }) => {
  await ready(page);
  // A replayed string scenario (it loops, making a string each time round), re-logged with decisions:
  // the same path as live play (frames, then decisions).
  await load(page, 'string.json', JSON.stringify(recording(stringScenario(['index', 'pinky']))));
  await expect.poll(async () => (await state(page)).mode).toBe('replay');
  await page.locator('#decision-log-toggle').check();
  await page.locator('#record-button').click();
  await expect.poll(async () => (await state(page)).recording).toBe(true);
  // A string made while logging, so "Wrong instrument?" has something to label.
  await expect.poll(async () => (await state(page)).lastCreated, { timeout: 10_000 }).not.toBeNull();
  await expect(page.locator('#wrong-instrument-button')).toBeEnabled();
  await page.locator('#intended-select').selectOption('violin');
  await page.locator('#wrong-instrument-button').click();
  await page.waitForTimeout(1500);
  const download = page.waitForEvent('download');
  await page.locator('#record-button').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^taut-decision-log-/);
  const rec = parseRecording(JSON.parse(readFileSync((await file.path())!, 'utf8')));
  expect(rec.decisionLog?.wrongInstrument).toEqual([expect.objectContaining({ made: 'sitar', intended: 'violin', fingers: ['index', 'pinky'] })]);
  const logged = rec.frames.filter((f) => f.decision);
  expect(logged.length).toBeGreaterThan(20);
  expect(logged.some((f) => f.decision!.strings.some((e) => e.type === 'created'))).toBe(true);
  const mismatches = compareDecisions(rec, replayDecisions(rec));
  expect(parityReport(rec, mismatches)).toMatch(/^Parity OK/);
});

test('instrument picker: tap a chip and strings are that instrument; tapping a string tag changes it', async ({ page }) => {
  await ready(page);
  await page.locator('#choice-select').selectOption('picker');
  const palette = page.getByRole('toolbar', { name: /Instrument picker/ });
  await expect(palette).toBeVisible();
  await palette.getByRole('button', { name: 'Harp' }).click();
  await expect(palette.getByRole('button', { name: 'Harp' })).toHaveAttribute('aria-pressed', 'true');
  expect((await state(page)).picker).toBe('harp');
  // Index + pinky would be a sitar by finger pairs: the picker wins.
  await load(page, 'string.json', JSON.stringify(recording(stringScenario(['index', 'pinky']))));
  await expect.poll(async () => (await state(page)).strings.find((s) => s.state === 'pinned')?.instrument ?? null, { timeout: 10_000 }).toBe('harp');
  const s = (await state(page)).strings.find((x) => x.state === 'pinned')!;
  expect(s.chosenBy).toBe('picker');
  // The tag on the pinned string: tap it to change the instrument (harp → oud, the next one).
  await expect.poll(async () => (await state(page)).stringTags.length).toBeGreaterThan(0);
  const tag = (await state(page)).stringTags.find((t) => t.id === s.id)!;
  const box = (await page.locator('#stage').boundingBox())!;
  await page.mouse.click(box.x + tag.x, box.y + tag.y);
  await expect.poll(async () => (await state(page)).strings.find((x) => x.id === s.id)?.instrument).toBe('oud');
  expect((await state(page)).strings.find((x) => x.id === s.id)?.chosenBy).toBe('fixed');
  // Back to finger pairs.
  await page.locator('#choice-select').selectOption('fingers');
  await expect(palette).toBeHidden();
  expect((await state(page)).picker).toBeNull();
});

for (const [w, h] of [[390, 844], [844, 390], [1280, 720]] as const) {
  test(`the palette does not cover the controls at ${w}×${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await ready(page);
    await load(page, 'string.json', JSON.stringify(recording(stringScenario())));
    await expect.poll(async () => (await state(page)).mode).toBe('replay');
    await page.getByRole('button', { name: 'Instrument picker', exact: true }).click();
    await expect(page.locator('#palette')).toBeVisible();
    const chips = await page.locator('#palette button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
    const others = await page.locator('#hud button:visible, #hud output:visible').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect));
    for (const c of chips) {
      expect(c.left).toBeGreaterThanOrEqual(0);
      expect(c.right).toBeLessThanOrEqual(w);
      expect(c.top).toBeGreaterThanOrEqual(0);
      expect(c.bottom).toBeLessThanOrEqual(h);
      // Big enough to tap.
      expect(Math.min(c.width, c.height)).toBeGreaterThanOrEqual(40);
      for (const o of others) expect(c.right <= o.left || c.left >= o.right || c.bottom <= o.top || c.top >= o.bottom, `chip overlaps a control at ${w}×${h}`).toBe(true);
    }
  });
}

test('angles test: runs (fast), saves angle labels, loop timings and the camera info', async ({ page }) => {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  await page.evaluate(() => (window as unknown as { __taut: { pinchTestSpeed(s: number): void } }).__taut.pinchTestSpeed(20));
  const download = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Angles test' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^taut-angles-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
  const rec = parseRecording(JSON.parse(readFileSync((await file.path())!, 'utf8')));
  expect(rec.pinchTest?.test).toBe('angles');
  const angles = new Set(rec.pinchTest!.steps.filter((s) => s.kind === 'angle').map((s) => s.angle));
  expect([...angles].sort()).toEqual(['back', 'fingers-at-camera', 'palm', 'pinky-side', 'thumb-side', 'tilt-down', 'tilt-up']);
  // Live frames carry the loop timings (lag, worker, main thread, skipped camera frames).
  expect(rec.frames.some((f) => f.loop && f.loop.lagMs > 0 && f.loop.workerMs !== undefined)).toBe(true);
  // The readout shows the live loop line.
  await expect(page.locator('#debug-readout .loop-line')).toContainText(/draw \d+ fps · det [\d.]+\/s · lag/);
});
