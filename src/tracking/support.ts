/**
 * Can this browser run hand tracking at all? (Round 3, browsers.) Checked
 * before the camera starts, so an old browser gets a clear message instead
 * of a failure deep inside MediaPipe.
 *
 * - WebAssembly with SIMD: Taut bundles only MediaPipe's SIMD build. Safari
 *   before 16.4 has no wasm SIMD (Chrome 91+, Firefox 89+ and Safari 16.4+ do).
 * - DecompressionStream, to unpack the models (Safari 16.4+, Chrome 80+, Firefox 113+).
 * - A camera API (navigator.mediaDevices.getUserMedia), which browsers give
 *   only on secure pages (https or localhost).
 * - WebGL: MediaPipe reads every camera image through WebGL, even when it
 *   detects on the CPU, so without WebGL it fails on its first image
 *   (`GLctx is undefined`). WebGL is missing when the browser's hardware
 *   acceleration or WebGL is turned off, or the graphics driver is blocked.
 */

/** Shown when the browser has no WebGL. */
export const NO_WEBGL_MESSAGE =
  'Hand tracking needs WebGL, which is turned off or unavailable in this browser. Turn on hardware acceleration in the browser settings and reload, or try another browser.';

/** The smallest module that uses a SIMD instruction (the probe from wasm-feature-detect). */
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

export interface Support {
  ok: boolean;
  /** Shown to the player when not ok. */
  message?: string;
}

export function wasmSimd(wasm: typeof WebAssembly | undefined = globalThis.WebAssembly): boolean {
  try {
    return !!wasm && typeof wasm.validate === 'function' && wasm.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}

/** Whether the browser can make a WebGL context (WebGL 2 or 1). Undefined where there is no canvas to ask (Node). */
export function hasWebGL(): boolean | undefined {
  try {
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      return !!(c.getContext('webgl2') ?? c.getContext('webgl'));
    }
    if (typeof OffscreenCanvas === 'function') {
      const c = new OffscreenCanvas(1, 1);
      return !!(c.getContext('webgl2') ?? c.getContext('webgl'));
    }
  } catch {
    return false;
  }
  return undefined;
}

/** Can hand tracking run here at all (no camera needed)? Checked as the page loads, before the model. */
export function checkTracking(env: { wasm?: typeof WebAssembly | undefined; webgl?: boolean | undefined; unpack?: boolean } = {}): Support {
  const wasm = 'wasm' in env ? env.wasm : globalThis.WebAssembly;
  const webgl = 'webgl' in env ? env.webgl : hasWebGL();
  if (!wasm) return { ok: false, message: 'This browser cannot run hand tracking (no WebAssembly). Please use a recent Chrome, Edge, Firefox or Safari.' };
  if (!wasmSimd(wasm) || !(env.unpack ?? typeof DecompressionStream === 'function')) {
    return { ok: false, message: 'This browser is too old for hand tracking. Please update it (Safari 16.4 or later, or a recent Chrome, Edge or Firefox).' };
  }
  if (webgl === false) return { ok: false, message: NO_WEBGL_MESSAGE };
  return { ok: true };
}

export function checkSupport(env: { wasm?: typeof WebAssembly | undefined; webgl?: boolean | undefined; unpack?: boolean; secure?: boolean; camera?: boolean } = {}): Support {
  const secure = env.secure ?? globalThis.isSecureContext !== false;
  const camera = env.camera ?? (typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia);
  const tracking = checkTracking(env);
  if (!tracking.ok) return tracking;
  if (!secure) return { ok: false, message: 'The camera only works on a secure page. Please open Taut with https://.' };
  if (!camera) return { ok: false, message: 'This browser does not let pages use the camera. Please use a recent Chrome, Edge, Firefox or Safari.' };
  return { ok: true };
}
