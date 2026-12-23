/**
 * The offline copy (src/offline): Taut opens and plays with the server gone, a new version shows on the very next load,
 * and a version that could not be stored completely never replaces one that was. The built site is served by the test
 * itself, so "no internet" is a server that is really switched off.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const BASE = '/Music-Taut/';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

test.use({ serviceWorkers: 'allow' });
test.skip(({ browserName }) => browserName !== 'chromium', 'service workers are checked in Chromium');

let site: string;
let server: Server | null = null;
let port = 0;
let asked: string[] = [];
/** Connected, but no answer ever comes (train wifi). */
let hanging = false;

/** Serves `site`; like some hosts, a missing file is answered with a web page. */
async function online(): Promise<void> {
  server = createServer((req, res) => {
    const path = decodeURI(req.url!.split('?')[0]!);
    asked.push(req.url!);
    if (hanging) return;
    let file = join(site, path.slice(BASE.length));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!path.startsWith(BASE) || !existsSync(file)) file = join(site, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server!.listen(port, () => r()));
  port = (server.address() as AddressInfo).port;
}

async function noInternet(): Promise<void> {
  const s = server;
  server = null;
  s?.closeAllConnections();
  await new Promise((r) => (s ? s.close(r) : r(null)));
}

test.beforeEach(async () => {
  site = mkdtempSync(join(tmpdir(), 'taut-site-'));
  cpSync('dist', site, { recursive: true });
  port = 0;
  asked = [];
  hanging = false;
  await online();
});
test.afterEach(async () => {
  await noInternet();
  rmSync(site, { recursive: true, force: true });
});

/** A new version: another title, and the app's code under a new address. */
function publish(title: string, tag: string): string {
  const old = readdirSync(join(site, 'assets')).find((f) => readFileSync(join(site, 'play/index.html'), 'utf8').includes(`src="${BASE}assets/${f}"`))!;
  const next = old.replace(/-[^-]+\.js$/, `-${tag}.js`);
  renameSync(join(site, 'assets', old), join(site, 'assets', next));
  for (const f of ['play/index.html', 'sw.js', ...readdirSync(join(site, 'assets')).filter((x) => /\.js$/.test(x)).map((x) => `assets/${x}`)]) {
    const p = join(site, f);
    writeFileSync(p, readFileSync(p, 'utf8').replaceAll(old, next).replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`));
  }
  return next;
}

type S = { offline: string; trackerReady: boolean; mode: string; fps: number };
const state = (page: Page) => page.evaluate(() => (window as unknown as { __taut: { state(): S } }).__taut.state());
const open = (page: Page) => page.goto(`http://localhost:${port}${BASE}play/?dev=1`);
const stored = (page: Page) => page.evaluate(async (b) => (await (await caches.open(`taut:${b}`)).keys()).map((r) => new URL(r.url).pathname.slice(b.length)), BASE);
const outcome = (page: Page) => expect.poll(async () => (await state(page)).offline, { timeout: 60_000 });

test('after one visit Taut opens and plays with the internet gone', { tag: '@tracker' }, async ({ page }) => {
  test.setTimeout(180_000);
  await open(page);
  await outcome(page).toBe('kept');
  // Also what only shows when something is wrong, and the colours.
  expect(await stored(page)).toEqual(expect.arrayContaining(['theme.js', 'illustrations/problem-camera-blocked.webp', 'illustrations/problem-too-dark.webp']));
  // A connection that never answers: the stored copy after a few seconds.
  hanging = true;
  await page.goto(`http://localhost:${port}${BASE}`, { waitUntil: 'commit', timeout: 20_000 });
  await expect(page.getByRole('heading').first()).toBeVisible();
  await noInternet();
  await open(page);
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect.poll(async () => (await state(page)).mode, { timeout: 60_000 }).toBe('live');
  await expect.poll(async () => (await state(page)).fps, { timeout: 30_000 }).toBeGreaterThan(0);
  // The landing page too.
  await page.goto(`http://localhost:${port}${BASE}`);
  await expect(page.getByRole('heading').first()).toBeVisible();
});

test('a new version shows on the next load; one that is not complete never replaces the stored one', { tag: '@tracker' }, async ({ page }) => {
  test.setTimeout(240_000);
  await open(page);
  await outcome(page).toBe('kept');
  const first = await stored(page);
  expect(first).toContain('models/hand_landmarker.task.gz');

  const two = publish('Version two', 'VERSION2');
  await open(page);
  await expect(page).toHaveTitle('Version two');
  await outcome(page).toBe('kept');
  const second = await stored(page);
  // The old code is gone; the big files were not fetched again.
  expect(second).toContain(`assets/${two}`);
  expect(second).toHaveLength(first.length);
  expect(asked.filter((u) => u.includes('.wasm')).length).toBeLessThanOrEqual(2);

  // Version three misses a file (published by halves): online it is shown, offline version two still is whole.
  const three = publish('Version three', 'VERSION3');
  const pose = readdirSync(join(site, 'assets')).find((f) => f.startsWith('pose.worker'))!;
  const sw = join(site, 'sw.js');
  writeFileSync(sw, readFileSync(sw, 'utf8').replace(pose, `pose.worker-missing.js`));
  await open(page);
  await expect(page).toHaveTitle('Version three');
  await outcome(page).toBe('failed');
  expect(await stored(page)).toContain(`assets/${two}`);
  await noInternet();
  await open(page);
  await expect(page).toHaveTitle('Version two');
  await expect.poll(async () => (await state(page)).trackerReady, { timeout: 60_000 }).toBe(true);
  expect(three).not.toBe(two);
});

test('the landing page by itself stores nothing and loads none of the big files', async ({ page }) => {
  await page.goto(`http://localhost:${port}${BASE}`, { waitUntil: 'networkidle' });
  expect(asked.filter((u) => /models|wasm|sw\.js/.test(u))).toEqual([]);
  expect(await page.evaluate(async () => [(await navigator.serviceWorker.getRegistrations()).length, (await caches.keys()).length])).toEqual([0, 0]);
});
