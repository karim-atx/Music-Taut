/// <reference lib="webworker" />
/**
 * Hand detection worker: runs MediaPipe off the main thread, so drawing and
 * (later) sound never wait for it (PLAN.md, Tech stack: Threading).
 */
import { installNetworkGuard } from './networkGuard';
import { createLandmarker, increasingTimestamps, toHandFrames } from './landmarker';
import type { FromWorker, ToWorker } from './workerProtocol';
import type { HandLandmarker } from '@mediapipe/tasks-vision';

installNetworkGuard();

// MediaPipe loads its wasm glue with `self.import(url)` when that exists, and
// clears `self.ModuleFactory` after each load. A second import() of the same
// module (the CPU fallback after the GPU try fails) is served from the module
// cache and does not run again, so set the global from the module's export.
(self as unknown as { import: (url: string) => Promise<void> }).import = async (url) => {
  const mod = (await import(/* @vite-ignore */ url)) as { default: unknown };
  (self as unknown as { ModuleFactory: unknown }).ModuleFactory = mod.default;
};

const scope = self as unknown as DedicatedWorkerGlobalScope;
const post = (msg: FromWorker) => scope.postMessage(msg);
const nextTs = increasingTimestamps();
let landmarker: HandLandmarker | null = null;

scope.onmessage = async (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    try {
      const made = await createLandmarker(true);
      landmarker = made.landmarker;
      post({ type: 'ready', delegate: made.delegate });
    } catch (err) {
      post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  } else if (msg.type === 'frame') {
    try {
      if (!landmarker) throw new Error('Hand tracking is not ready');
      const t0 = performance.now();
      const result = landmarker.detectForVideo(msg.image, nextTs(msg.timestampMs));
      const detectionMs = performance.now() - t0;
      post({ type: 'result', id: msg.id, hands: toHandFrames(result), detectionMs });
    } catch (err) {
      post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
    } finally {
      msg.image.close();
    }
  } else if (msg.type === 'close') {
    landmarker?.close();
    landmarker = null;
    scope.close();
  }
};
