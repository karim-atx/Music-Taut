/**
 * The large files hand tracking loads: MediaPipe's wasm and the two models, from this site's own folder.
 *
 * In a build each address ends in a short hash of the file (`?v=…`, vite.config.ts), so a browser or the offline copy
 * (src/offline) can keep it for good: a new MediaPipe or model always has a new address, and an old file can never be
 * mixed with newer code. A build has the models gzipped, a quarter smaller (hosts do not compress `.task` files), and
 * only so: every browser that can run hand tracking can unpack them (support.ts).
 */
import type { WasmFileset } from '@mediapipe/tasks-vision';

/** File → hash; empty in dev and in unit tests. */
declare const __TAUT_FILES__: Record<string, string> | undefined;

const hashes: Record<string, string> = typeof __TAUT_FILES__ === 'undefined' ? {} : __TAUT_FILES__;

const address = (path: string, hash = hashes[path]) => `${import.meta.env.BASE_URL}${path}${hash ? `?v=${hash}` : ''}`;

/**
 * MediaPipe's wasm: its ES module build, with SIMD (support.ts checks for it), in the workers and on the page alike.
 *
 * MediaPipe takes its wasm glue from the global `ModuleFactory` and clears it after each use. It is set here from the
 * module itself (so no loader address is passed on): on the page MediaPipe would load the glue with a plain <script>,
 * which needs a second copy of the 15 MB wasm, and a second import() of a module does not run it again.
 */
export async function wasmFiles(): Promise<WasmFileset> {
  const name = 'wasm/vision_wasm_module_internal';
  const glue = (await import(/* @vite-ignore */ address(`${name}.js`))) as { default: unknown };
  (globalThis as unknown as { ModuleFactory: unknown }).ModuleFactory = glue.default;
  return { wasmLoaderPath: '', wasmBinaryPath: address(`${name}.wasm`) };
}

async function load(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  // Some hosts answer a missing file with a web page.
  if (!res.ok || res.headers.get('content-type')?.includes('text/html')) throw new Error(`${url.split('?')[0]} could not be loaded (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

const isGzip = (b: Uint8Array) => b[0] === 0x1f && b[1] === 0x8b;

/**
 * A model that is still loading, in the form MediaPipe takes: it starts its wasm meanwhile and then waits for this. (By
 * itself it only starts loading the model once the wasm runs.)
 */
export function whenLoaded(model: Promise<Uint8Array>): ReadableStreamDefaultReader<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async start(c) {
      c.enqueue(await model);
      c.close();
    },
  }).getReader();
}

/** A model's bytes. */
export async function modelBytes(name: 'hand_landmarker' | 'pose_landmarker_lite'): Promise<Uint8Array> {
  const path = `models/${name}.task`;
  const hash = hashes[path];
  // In dev: the model as it is in public/.
  if (!hash) return load(address(path));
  const bytes = await load(address(`${path}.gz`, hash));
  // A host may have unpacked it on the way.
  if (!isGzip(bytes)) return bytes;
  return new Uint8Array(await new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
