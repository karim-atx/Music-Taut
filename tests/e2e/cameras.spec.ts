/**
 * Switching cameras while playing. Chromium's one fake camera plays three: a front one, a back one, and one that never
 * starts ("in use by another app").
 */
import { expect, test, type Page } from '@playwright/test';

type Pt = { x: number; y: number };
type S = { mode: string; view: { width: number; height: number }; source: { mirrored: boolean } | null; fps: number; strings: { state: string; midi: number; screen: Pt[] }[] };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());

async function threeCameras(page: Page, names = ['front', 'back', 'busy']): Promise<void> {
  await page.addInitScript((names) => {
    const w = window as unknown as { __tracks: { id: string; track: MediaStreamTrack }[] };
    w.__tracks = [];
    const md = navigator.mediaDevices;
    const real = md.getUserMedia.bind(md);
    md.enumerateDevices = async () => names.map((id) => ({ kind: 'videoinput', deviceId: id, label: `${id[0]!.toUpperCase()}${id.slice(1)} camera`, groupId: '', toJSON: () => ({}) }) as MediaDeviceInfo);
    md.getUserMedia = async (c) => {
      const v = { ...(c!.video as MediaTrackConstraints) };
      const id = (v.deviceId as { exact: string } | undefined)?.exact ?? 'front';
      delete v.deviceId;
      if (id === 'busy') throw new DOMException('busy', 'NotReadableError');
      if (!names.includes(id)) throw new DOMException('gone', 'OverconstrainedError');
      const s = await real({ video: v, audio: false });
      const track = s.getVideoTracks()[0]!;
      const settings = track.getSettings.bind(track);
      track.getSettings = () => ({ ...settings(), deviceId: id, facingMode: id === 'back' ? 'environment' : 'user' });
      const apply = track.applyConstraints.bind(track);
      track.applyConstraints = (k) => {
        const { deviceId: _d, ...rest } = k ?? {};
        return apply(rest);
      };
      w.__tracks.push({ id, track });
      return s;
    };
  }, names);
}
const liveCameras = (page: Page) =>
  page.evaluate(() => (window as unknown as { __tracks: { id: string; track: MediaStreamTrack }[] }).__tracks.filter((x) => x.track.readyState === 'live').map((x) => x.id));

async function start(page: Page): Promise<void> {
  await page.goto('./?dev=1');
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 45_000 }).toBe('live');
}

test('switching: strings stay in place, the old camera goes off, the back camera is not mirrored, a camera that fails gives way to the one before', { tag: '@tracker' }, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await threeCameras(page);
  await start(page);
  expect((await state(page)).source!.mirrored).toBe(true);
  await page.mouse.move(520, 220);
  await page.mouse.down();
  await page.mouse.move(800, 260, { steps: 5 });
  await page.mouse.up();
  const { strings: [made], view: viewBefore } = await state(page);
  const before = made!;

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const select = page.getByLabel('Camera', { exact: true });
  await expect(select).toHaveValue('front');
  await expect(select.locator('option')).toHaveText(['Front camera', 'Back camera', 'Busy camera']);
  await page.screenshot({ path: 'test-results/camera-choice.png' });
  await select.selectOption('back');
  // Settings closes, so the message about the change is never behind it.
  await expect(page.locator('#settings-panel')).toBeHidden();
  await expect.poll(async () => (await state(page)).source?.mirrored, { timeout: 15_000 }).toBe(false);
  expect(await liveCameras(page)).toEqual(['back']);
  await expect(page.locator('#debug-readout')).not.toContainText('mirrored');
  const { strings: [kept], view: viewAfter } = await state(page);
  const after = kept!;
  expect(after.midi).toBe(before.midi);
  // Measured in the picture: a camera on a busy machine falls back to 640×480 (camera.ts), which fills the screen with less of it.
  const inPicture = (p: { x: number; y: number }, v: { width: number; height: number }) => ({ x: ((p.x - 640) / Math.min(v.width, v.height)) * 720, y: ((p.y - 360) / Math.min(v.width, v.height)) * 720 });
  for (const i of [0, 1]) {
    const [was, is] = [inPicture(before.screen[i]!, viewBefore), inPicture(after.screen[i]!, viewAfter)];
    expect(is.x).toBeCloseTo(was.x, 0);
    expect(is.y).toBeCloseTo(was.y, 0);
  }
  // Hand tracking goes on with the new camera.
  await expect.poll(async () => (await state(page)).fps, { timeout: 15_000 }).toBeGreaterThan(0);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await select.selectOption('busy');
  await expect(page.locator('#toast')).toContainText('the one before is back', { timeout: 15_000 });
  await expect(select).toHaveValue('back');
  expect(await liveCameras(page)).toEqual(['back']);
  const s = await state(page);
  expect(s.mode).toBe('live');
  expect(s.source!.mirrored).toBe(false);
  expect(s.strings).toHaveLength(1);

  // Remembered: the back camera from the start next time.
  await start(page);
  expect((await state(page)).source!.mirrored).toBe(false);
});

test('a remembered camera that is gone: the front camera, quietly; with one camera there is nothing to choose', { tag: '@tracker' }, async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('taut.camera', 'unplugged'));
  await threeCameras(page, ['front']);
  await start(page);
  expect(await liveCameras(page)).toEqual(['front']);
  await expect(page.locator('#start-error')).toBeHidden();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('#hand-tools-switch')).toBeVisible();
  await expect(page.locator('#camera-row')).toBeHidden();
});
