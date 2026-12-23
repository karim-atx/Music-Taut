/**
 * Recognition audit tools in the browser:
 * - live vs replay parity: a session played in the browser with the
 *   decision log on replays in Node (the offline pipeline) to exactly the
 *   same decisions;
 * - "Wrong instrument?" labels the last string in the log;
 * - the instrument picker: tap a chip, then every string is that instrument;
 * - tapping a string's tag opens its menu, which changes its instrument.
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

test('a session logged in the browser replays offline to exactly the same decisions; Wrong instrument is logged', { tag: '@tracker' }, async ({ page }) => {
  // Finger pairs ("Advanced: choose instrument by finger"), so index + pinky makes a sitar.
  await page.addInitScript(() => localStorage.setItem('taut.fingerMode', '1'));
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

test('instrument picker: tap a chip and strings are that instrument; tapping a string tag opens its menu, which changes it', { tag: '@tracker' }, async ({ page }) => {
  await ready(page);
  // The picker is the default (guitar chosen); the palette shows once playing (here a replay, which loops).
  await expect(page.locator('#choice-select')).toHaveValue('picker');
  await load(page, 'string.json', JSON.stringify(recording(stringScenario(['index', 'pinky']))));
  await expect.poll(async () => (await state(page)).mode).toBe('replay');
  const palette = page.getByRole('toolbar', { name: /Instrument picker/ });
  await expect(palette).toBeVisible();
  await palette.getByRole('button', { name: 'Harp' }).click();
  await expect(palette.getByRole('button', { name: 'Harp' })).toHaveAttribute('aria-pressed', 'true');
  expect((await state(page)).picker).toBe('harp');
  // Start the replay again: play starts fresh, with the chosen instrument kept.
  await load(page, 'string.json', JSON.stringify(recording(stringScenario(['index', 'pinky']))));
  // Index + pinky would be a sitar by finger pairs: the picker wins.
  await expect.poll(async () => (await state(page)).strings.find((s) => s.state === 'pinned')?.instrument ?? null, { timeout: 10_000 }).toBe('harp');
  const s = (await state(page)).strings.find((x) => x.state === 'pinned')!;
  expect(s.chosenBy).toBe('picker');
  // The tag on the pinned string: tap it for the string's menu, and change the instrument (harp → oud).
  await expect.poll(async () => (await state(page)).stringTags.length).toBeGreaterThan(0);
  const tag = (await state(page)).stringTags.find((t) => t.id === s.id)!;
  const box = (await page.locator('#stage').boundingBox())!;
  await page.mouse.click(box.x + tag.x, box.y + tag.y);
  const menu = page.locator('#string-menu');
  await menu.getByRole('button', { name: 'Instrument' }).click();
  await menu.getByRole('button', { name: 'Oud' }).click();
  await expect.poll(async () => (await state(page)).strings.find((x) => x.id === s.id)?.instrument).toBe('oud');
  expect((await state(page)).strings.find((x) => x.id === s.id)?.chosenBy).toBe('fixed');
  // Back to finger pairs.
  await page.locator('#choice-select').selectOption('fingers');
  await expect(palette).toBeHidden();
  expect((await state(page)).picker).toBeNull();
});

for (const [w, h] of [[390, 844], [844, 390], [1280, 720]] as const) {
  test(`the palette does not cover the controls at ${w}×${h}`, { tag: '@tracker' }, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await ready(page);
    await load(page, 'string.json', JSON.stringify(recording(stringScenario())));
    await expect.poll(async () => (await state(page)).mode).toBe('replay');
    // The palette is shown by default (picker mode).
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

test('picker mode is the default: index pinches make the chosen instrument; "Advanced: choose instrument by finger" switches to finger pairs and is remembered', { tag: '@tracker' }, async ({ page }) => {
  await ready(page);
  await load(page, 'string.json', JSON.stringify(recording(stringScenario(['index', 'index']))));
  await expect.poll(async () => (await state(page)).mode).toBe('replay');
  const toggle = page.getByRole('button', { name: 'Advanced: choose instrument by finger' });
  await page.getByRole('button', { name: 'More controls' }).click();
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  expect((await state(page)).picker).toBe('guitar');
  await expect(page.locator('#palette')).toBeVisible();
  // Guitar is chosen from the start, so an index pinch on both hands works at once.
  await expect.poll(async () => (await state(page)).strings.find((s) => s.state === 'pinned')?.chosenBy ?? null, { timeout: 10_000 }).toBe('picker');
  const box = await toggle.boundingBox();
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(40);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#palette')).toBeHidden();
  expect((await state(page)).picker).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('taut.fingerMode'))).toBe('1');
  // Remembered after a reload.
  await ready(page);
  expect((await state(page)).picker).toBeNull();
  await load(page, 'string.json', JSON.stringify(recording(stringScenario(['index', 'pinky']))));
  await expect.poll(async () => (await state(page)).strings.find((s) => s.state === 'pinned')?.instrument ?? null, { timeout: 10_000 }).toBe('sitar');
  await page.getByRole('button', { name: 'More controls' }).click();
  await expect(page.getByRole('button', { name: 'Advanced: choose instrument by finger' })).toHaveAttribute('aria-pressed', 'true');
  // And back.
  await page.getByRole('button', { name: 'Advanced: choose instrument by finger' }).click();
  expect((await state(page)).picker).toBe('guitar');
  expect(await page.evaluate(() => localStorage.getItem('taut.fingerMode'))).toBeNull();
});

test('guided play: tasks wait with Retry and Skip, skip themselves at the time limit (fast), and the recording saves the tries', { tag: '@tracker' }, async ({ page }) => {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  // 8× faster: each task waits 2 s instead of 16 (about 37 s in all).
  await page.evaluate(() => (window as unknown as { __taut: { pinchTestSpeed(s: number): void } }).__taut.pinchTestSpeed(8));
  const download = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Guided play' }).click();
  const card = page.getByRole('region', { name: 'Guided play' });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: /^Retry/ })).toBeVisible();
  // Skip the intro card, and the first get-ready card if it is still up, to reach a task.
  const skip = card.getByRole('button', { name: /^Skip/ });
  await skip.click();
  await expect.poll(async () => (await card.textContent()) ?? '', { timeout: 10_000 }).toMatch(/task \d+ of 15/);
  // In picker mode (the default) the card asks to choose on the palette.
  await expect(card).toContainText('on the palette');
  await card.getByRole('button', { name: /^Retry/ }).click();
  await skip.click();
  // The fake camera shows no hands: the other tasks skip themselves at the time limit.
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^taut-guided-play-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
  const rec = parseRecording(JSON.parse(readFileSync((await file.path())!, 'utf8')));
  expect(rec.pinchTest?.test).toBe('guided-play');
  expect(rec.pinchTest?.mode).toBe('picker');
  expect(rec.guidedPlay?.mode).toBe('picker');
  const tasks = rec.guidedPlay!.tasks;
  expect(tasks).toHaveLength(15);
  expect(tasks.every((t) => t.outcome !== 'success' && t.made.length === 0)).toBe(true);
  // Three stretch-and-pin tasks (one per view) save their target note.
  expect(tasks.filter((t) => t.targetNote !== undefined && Array.isArray(t.pinned))).toHaveLength(3);
  expect(tasks.filter((t) => t.outcome === 'skipped').length).toBeGreaterThanOrEqual(1);
  // The task Retry was pressed in counts a try with no string.
  expect(tasks.some((t) => t.noStringTries === 1 && t.tries === 1)).toBe(true);
  // Every frame is labelled; task cards carry the instrument asked for.
  expect(rec.frames.every((f) => f.label)).toBe(true);
  expect(rec.pinchTest!.steps.filter((s) => s.kind === 'make' && s.instrument)).toHaveLength(15);
  await expect(card).toBeHidden();
  await expect(page.locator('#dev-status')).toContainText('Saved taut-guided-play-');
});

test('angles test: runs (fast), saves angle labels, loop timings and the camera info', { tag: '@tracker' }, async ({ page }) => {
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

test('tracking configuration: ?config= and ?mech= pick it, the readout shows it; the debug view toggles draw without errors', { tag: '@tracker' }, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./?dev=1&config=baseline&mech=+refindCrops');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
  type C = { trackingConfig: { name: string; changed: string[]; features: Record<string, unknown>; confidence: Record<string, number> } };
  const cfg = (await page.evaluate(() => (window as unknown as { __taut: { state(): C } }).__taut.state())).trackingConfig;
  expect(cfg.name).toBe('baseline');
  expect(cfg.changed).toEqual(['+refindCrops']);
  expect(cfg.features.refindCrops).toBe(true);
  expect(cfg.features.confirmFrames).toBe(1);
  expect(cfg.confidence.minHandPresenceConfidence).toBe(0.5);
  await expect(page.locator('#debug-readout')).toContainText('config baseline +refindCrops');
  await page.getByLabel('Colour hands by source').check();
  await page.waitForTimeout(500);
  await page.getByLabel('Raw MediaPipe only').check();
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});
