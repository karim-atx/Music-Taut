/// <reference lib="webworker" />
/**
 * Shared set-up for the MediaPipe workers (hands, pose): no network requests
 * except this site's own files, and MediaPipe's wasm glue loaded as an ES
 * module.
 *
 * MediaPipe loads its wasm glue with `self.import(url)` when that exists, and
 * clears `self.ModuleFactory` after each load. A second import() of the same
 * module (the CPU fallback after the GPU try fails, or another model) is
 * served from the module cache and does not run again, so set the global from
 * the module's export.
 */
import { installNetworkGuard } from './networkGuard';

export function setUpMediaPipeWorker(): void {
  installNetworkGuard();
  (self as unknown as { import: (url: string) => Promise<void> }).import = async (url) => {
    const mod = (await import(/* @vite-ignore */ url)) as { default: unknown };
    (self as unknown as { ModuleFactory: unknown }).ModuleFactory = mod.default;
  };
}
