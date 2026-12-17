/**
 * Blocks requests to other servers from inside the detection worker.
 *
 * The page's Content-Security-Policy (vite.config.ts) is a <meta> tag, and a
 * worker loaded from its own URL does not inherit it. MediaPipe's built-in
 * usage logger calls fetch() to https://odml.pa.googleapis.com every 60 s, so
 * without this guard it would get out from the worker. Only same-origin
 * requests (the model, the wasm) and blob:/data: URLs are allowed.
 */

/** True when `url` may be requested: same origin as `origin`, or a blob:/data: URL. */
export function isAllowedUrl(url: string, origin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url, origin);
  } catch {
    return false;
  }
  if (parsed.protocol === 'blob:' || parsed.protocol === 'data:') return true;
  return parsed.origin === origin;
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

interface GuardableScope {
  location: { origin: string };
  fetch: typeof fetch;
  XMLHttpRequest?: { prototype: { open: (...args: never[]) => void } };
}

/** Replaces fetch (and XMLHttpRequest.open) on `scope` with versions that refuse other servers. */
export function installNetworkGuard(scope: GuardableScope = globalThis as unknown as GuardableScope): void {
  const origin = scope.location.origin;
  const realFetch = scope.fetch.bind(scope);
  scope.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    if (!isAllowedUrl(url, origin)) {
      return Promise.reject(new TypeError(`Taut blocks requests to other servers (${new URL(url, origin).origin}).`));
    }
    return realFetch(input, init);
  };
  const xhr = scope.XMLHttpRequest?.prototype;
  if (xhr) {
    const realOpen = xhr.open as (this: unknown, method: string, url: string | URL, ...rest: unknown[]) => void;
    xhr.open = function (this: unknown, method: string, url: string | URL, ...rest: unknown[]) {
      if (!isAllowedUrl(String(url), origin)) throw new TypeError('Taut blocks requests to other servers.');
      realOpen.call(this, method, url, ...rest);
    } as never;
  }
}
