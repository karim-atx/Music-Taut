import { describe, expect, it, vi } from 'vitest';
import { installNetworkGuard, isAllowedUrl } from '../../src/tracking/networkGuard';
import { increasingTimestamps } from '../../src/tracking/landmarker';

const ORIGIN = 'https://karim-atx.github.io';

describe('isAllowedUrl', () => {
  it('allows this site, relative paths, blob: and data:', () => {
    expect(isAllowedUrl(`${ORIGIN}/Music-Taut/models/hand_landmarker.task`, ORIGIN)).toBe(true);
    expect(isAllowedUrl('/Music-Taut/wasm/vision_wasm_module_internal.wasm', ORIGIN)).toBe(true);
    expect(isAllowedUrl('blob:https://karim-atx.github.io/1234', ORIGIN)).toBe(true);
    expect(isAllowedUrl('data:application/octet-stream;base64,AA==', ORIGIN)).toBe(true);
  });

  it("refuses MediaPipe's usage logger and any other server", () => {
    expect(isAllowedUrl('https://odml.pa.googleapis.com/v1/log', ORIGIN)).toBe(false);
    expect(isAllowedUrl('http://karim-atx.github.io/', ORIGIN)).toBe(false);
    expect(isAllowedUrl('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision', ORIGIN)).toBe(false);
  });
});

describe('installNetworkGuard', () => {
  it('blocks fetch to other servers and passes same-origin requests through', async () => {
    const realFetch = vi.fn(async () => new Response('ok'));
    const scope = { location: { origin: ORIGIN }, fetch: realFetch as unknown as typeof fetch };
    installNetworkGuard(scope);

    await expect(
      scope.fetch('https://odml.pa.googleapis.com/v1/log', { method: 'POST', body: 'x' }),
    ).rejects.toThrow(/blocks requests/);
    expect(realFetch).not.toHaveBeenCalled();

    await scope.fetch('/Music-Taut/models/hand_landmarker.task');
    expect(realFetch).toHaveBeenCalledTimes(1);
  });

  it('blocks XMLHttpRequest.open to other servers', () => {
    const open = vi.fn();
    class FakeXhr {
      open(..._args: unknown[]) {
        open(..._args);
      }
    }
    const scope = {
      location: { origin: ORIGIN },
      fetch: (async () => new Response()) as typeof fetch,
      XMLHttpRequest: FakeXhr as unknown as { prototype: { open: (...args: never[]) => void } },
    };
    installNetworkGuard(scope);
    const xhr = new FakeXhr();
    expect(() => xhr.open('POST', 'https://odml.pa.googleapis.com/v1/log')).toThrow(/blocks requests/);
    xhr.open('GET', '/Music-Taut/wasm/x.wasm');
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('increasingTimestamps', () => {
  it('never repeats or goes back, as MediaPipe VIDEO mode requires', () => {
    const next = increasingTimestamps();
    expect([10, 10, 5, 20.5, 21].map(next)).toEqual([10, 11, 12, 20.5, 21.5]);
  });
});
