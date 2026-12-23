/**
 * Keeps a copy of the app on this device for playing without internet (sw.js explains how, and why nobody can get
 * stuck on an old version). Only in a build, only from the app page, and only after hand tracking has loaded, so it
 * never slows the first start and a visitor who only reads the landing page downloads nothing extra.
 * Every failure is harmless: private browsing, blocked storage or a full device just means no offline copy.
 *
 * `?offline=0` removes it all from this device (for support).
 */
const WAIT_MS = 4000;

/** What came of it (read by the browser tests). */
export const offline = { state: 'off' as 'off' | 'waiting' | 'kept' | 'failed' };

export function keepOffline(trackerReady: Promise<unknown>): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const sw = navigator.serviceWorker;
  if (new URLSearchParams(location.search).get('offline') === '0') {
    void remove().catch(() => {});
    return;
  }
  void trackerReady
    .then(() => new Promise((r) => setTimeout(r, WAIT_MS)))
    .then(async () => {
      offline.state = 'waiting';
      sw.addEventListener('message', (e: MessageEvent<{ type?: string; ok?: boolean }>) => {
        if (e.data?.type === 'kept') offline.state = e.data.ok ? 'kept' : 'failed';
      });
      const reg = await sw.register(`${import.meta.env.BASE_URL}sw.js`);
      // A new version of it may be on its way in: let that one store its own files.
      const next = reg.installing ?? reg.waiting;
      if (next) await new Promise<void>((done) => next.addEventListener('statechange', () => (next.state === 'activated' || next.state === 'redundant') && done()));
      reg.active?.postMessage('keep');
    })
    .catch(() => {
      offline.state = 'failed';
    });
}

async function remove(): Promise<void> {
  const base = import.meta.env.BASE_URL;
  const reg = await navigator.serviceWorker.getRegistration(base);
  if (reg?.scope === new URL(base, location.href).href) await reg.unregister();
  await caches.delete(`taut:${base}`);
}
