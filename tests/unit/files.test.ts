/** Hand tracking's big files: addresses with their hash, packed models, hosts that unpack or answer with a web page. */
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';

const MODEL = new Uint8Array(5000).map((_, i) => i % 7);

async function files(hashes: Record<string, string>, answer: (url: string) => Response) {
  vi.resetModules();
  vi.stubGlobal('__TAUT_FILES__', hashes);
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (u: string) => (asked.push(u), answer(u)));
  return { ...(await import('../../src/tracking/files')), asked };
}
afterEach(() => vi.unstubAllGlobals());

const HASHED = { 'models/hand_landmarker.task': 'abc', 'wasm/vision_wasm_module_internal.wasm': 'def' };

describe('big files', () => {
  it('in a build: the packed model under its hash, unpacked here, or already unpacked by the host', async () => {
    for (const body of [gzipSync(MODEL), MODEL]) {
      const f = await files(HASHED, () => new Response(new Uint8Array(body)));
      expect(await f.modelBytes('hand_landmarker')).toEqual(MODEL);
      expect(f.asked).toEqual([expect.stringMatching(/models\/hand_landmarker\.task\.gz\?v=abc$/)]);
      expect(f.wasmFiles(true).wasmBinaryPath).toMatch(/vision_wasm_module_internal\.wasm\?v=def$/);
    }
  });

  it('in dev, or where the browser cannot unpack: the plain model', async () => {
    const dev = await files({}, () => new Response(MODEL));
    expect(await dev.modelBytes('hand_landmarker')).toEqual(MODEL);
    expect(dev.asked[0]).toMatch(/hand_landmarker\.task$/);
    const old = await files(HASHED, () => new Response(MODEL));
    vi.stubGlobal('DecompressionStream', undefined);
    expect(await old.modelBytes('hand_landmarker')).toEqual(MODEL);
    expect(old.asked[0]).toMatch(/hand_landmarker\.task\?v=abc$/);
  });

  it('missing, or a web page instead: an error, also for MediaPipe waiting for it', async () => {
    for (const res of [() => new Response('', { status: 404 }), () => new Response('<html>', { headers: { 'content-type': 'text/html' } })]) {
      const f = await files(HASHED, res);
      await expect(f.whenLoaded(f.modelBytes('hand_landmarker')).read()).rejects.toThrow('could not be loaded');
    }
    const ok = await files(HASHED, () => new Response(MODEL));
    const r = ok.whenLoaded(ok.modelBytes('hand_landmarker'));
    expect((await r.read()).value).toEqual(MODEL);
    expect((await r.read()).done).toBe(true);
  });
});
