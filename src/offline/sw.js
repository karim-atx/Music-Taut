/**
 * Service worker: Taut opens and plays without internet after the first time it was played (docs/PLAN.md, Offline).
 * The build fills in the lists and puts it at the top of the site (vite.config.ts); it never runs in `npm run dev`.
 *
 * It must never keep anyone on an old version:
 * - Pages always come from the network; the stored copy is only for when there is none.
 * - Files whose address names their content (assets/…-hash, …?v=hash) come from the store when it has them: such an
 *   address can only ever mean that one file. Anything else also comes from the network first.
 * - The stored pages are replaced only once every file of the new version is stored, and only then are the old files
 *   deleted: offline there is always one complete version, the newest that was fully loaded.
 * If storing fails (no space, private browsing, a lost connection), nothing changes: the site works as without this.
 */
const BASE = '__BASE__';
const STORE = `taut:${BASE}`;
/** Files that never change under their address. */
const FOREVER = __FOREVER__;
/** The models: packed, or as they are for browsers that cannot unpack them. */
const MODELS = 'DecompressionStream' in self ? __MODELS_GZ__ : __MODELS__;
/** Files without a hash in their address. */
const OTHER = __OTHER__;
const PAGES = ['', 'play/'];

// Any version of this file works with any version of the pages, so a new one takes over at once.
self.addEventListener('install', () => self.skipWaiting());

/** A good answer. Some hosts answer a missing file with a web page: never store that as a script. */
const good = (res, page = false) => res.ok && res.type === 'basic' && (page || !(res.headers.get('content-type') || '').includes('text/html'));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(BASE) || req.headers.has('range')) return;
  if (req.mode === 'navigate') e.respondWith(networkFirst(req, url));
  else if (url.pathname.startsWith(`${BASE}assets/`) || url.searchParams.has('v')) e.respondWith(storeFirst(e, req));
  else e.respondWith(networkFirst(req, url));
});

async function networkFirst(req, url) {
  try {
    // Asks the server whether its copy is still the same, instead of trusting a recent one.
    return await fetch(req, { cache: 'no-cache' });
  } catch (err) {
    const store = await caches.open(STORE);
    const hit = (await store.match(url.pathname)) || (req.mode === 'navigate' && (await store.match(`${url.pathname}/`)));
    if (hit) return hit;
    throw err;
  }
}

async function storeFirst(e, req) {
  const store = await caches.open(STORE).catch(() => null);
  const hit = store && (await store.match(req.url).catch(() => undefined));
  if (hit) return hit;
  const res = await fetch(req);
  if (store && good(res)) e.waitUntil(store.put(req.url, res.clone()).catch(() => {}));
  return res;
}

/** The app asks for this once hand tracking has loaded: the big files are then in the browser's own cache already. */
self.addEventListener('message', (e) => {
  if (e.data !== 'keep') return;
  const done = keep().then((ok) => ok, () => false);
  e.waitUntil(done.then((ok) => e.source && e.source.postMessage({ type: 'kept', ok })));
});

async function keep() {
  const store = await caches.open(STORE);
  const forever = [...FOREVER, ...MODELS];
  for (const f of forever) {
    if (await store.match(BASE + f)) continue;
    const res = await fetch(BASE + f);
    if (!good(res)) return false;
    await store.put(BASE + f, res);
  }
  const rest = [];
  for (const f of [...OTHER, ...PAGES]) {
    const page = PAGES.includes(f);
    const res = await fetch(BASE + f, { cache: 'no-cache' });
    if (!good(res, page)) return false;
    // A page of another version (published this minute) needs other files: the next visit stores that one.
    if (page && ![...(await res.clone().text()).matchAll(/assets\/[\w.-]+/g)].every((m) => forever.includes(m[0]))) return false;
    rest.push([BASE + f, res]);
  }
  for (const [address, res] of rest) await store.put(address, res);
  const wanted = new Set([...forever, ...OTHER, ...PAGES].map((f) => new URL(BASE + f, location.origin).href));
  for (const old of await store.keys()) if (!wanted.has(old.url)) await store.delete(old);
  return true;
}
