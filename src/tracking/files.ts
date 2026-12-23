/**
 * The large files hand tracking loads: MediaPipe's wasm and the two models, from this site's own folder.
 *
 * In a build each address ends in a short hash of the file (`?v=…`, vite.config.ts), so a browser or the offline copy
 * (src/offline) can keep it for good: a new MediaPipe or model always has a new address, and an old file can never be
 * mixed with newer code. The build also has the models gzipped, a quarter smaller: hosts do not compress `.task` files.
 */
import type { WasmFileset } from '@mediapipe/tasks-vision';

/** File → hash; empty in dev and in unit tests. */
declare const __TAUT_FILES__: Record<string, string> | undefined;

const hashes: Record<string, string> = typeof __TAUT_FILES__ === 'undefined' ? {} : __TAUT_FILES__;

const address = (path: string, hash = hashes[path]) => `${import.meta.env.BASE_URL}${path}${hash ? `?v=${hash}` : ''}`;

/** MediaPipe's wasm. `useModule`: the build for module workers (loaded with import()). Always with SIMD (support.ts checks for it). */
export function wasmFiles(useModule: boolean): WasmFileset {
  const name = `wasm/vision_wasm_${useModule ? 'module_' : ''}internal`;
  return { wasmLoaderPath: address(`${name}.js`), wasmBinaryPath: address(`${name}.wasm`) };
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
  // (Firefox before 113 cannot unpack.)
  if (!hash || typeof DecompressionStream === 'undefined') return load(address(path));
  const bytes = await load(address(`${path}.gz`, hash));
  // A host may have unpacked it on the way.
  if (!isGzip(bytes)) return bytes;
  return new Uint8Array(await new Response(new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
