/**
 * What the browser says about this device, for the starting capability tier
 * (tiers.ts) and for recordings (so a slow recording can be put down to its
 * device). Read once; nothing leaves the device.
 */
import type { DeviceInfo, Pressure } from './tiers';

/** The WebGL renderer string (e.g. "ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 …)"), where the browser gives it. */
export function webglRenderer(): string | undefined {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl');
    if (!gl) return undefined;
    // Chrome gives the real name through the debug extension; Firefox deprecated it (a console warning) and gives the
    // same through RENDERER, and Safari a general name either way (QA round 2, vision F12).
    const firefox = /Firefox\//.test(navigator.userAgent);
    const ext = firefox ? null : gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    // Free the context at once (Firefox logs "WebGL context was lost" for this; it is let go with the canvas there).
    if (!firefox) gl.getExtension('WEBGL_lose_context')?.loseContext();
    return typeof name === 'string' ? name : undefined;
  } catch {
    return undefined;
  }
}

export function readDeviceInfo(delegate?: 'GPU' | 'CPU'): DeviceInfo {
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  // Android tablets report userAgentData.mobile = false: a touch screen with no fine pointer counts as mobile too.
  const touchOnly = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  const mobile =
    (nav.userAgentData?.mobile ?? (/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1))) || touchOnly;
  const d: DeviceInfo = { mobile };
  if (nav.hardwareConcurrency) d.cores = nav.hardwareConcurrency;
  if (typeof nav.deviceMemory === 'number') d.memoryGB = nav.deviceMemory;
  const r = webglRenderer();
  if (r) d.renderer = r;
  if (delegate) d.delegate = delegate;
  return d;
}

/** One line for recordings and the debug view: "mobile · 8 cores · 4 GB · ANGLE (…)". */
export function describeDevice(d: DeviceInfo): string {
  return [d.mobile ? 'mobile' : 'desktop', d.cores ? `${d.cores} cores` : '', d.memoryGB ? `${d.memoryGB} GB` : '', d.renderer ?? ''].filter(Boolean).join(' · ');
}

/**
 * Watches the Compute Pressure API (Chrome desktop; elsewhere nothing happens).
 * Returns a function that stops watching.
 */
export function watchPressure(onChange: (state: Pressure) => void): () => void {
  type Observer = { observe(source: string, opts?: { sampleInterval?: number }): Promise<void>; disconnect(): void };
  const Ctor = (globalThis as unknown as { PressureObserver?: new (cb: (records: { state: Pressure }[]) => void) => Observer }).PressureObserver;
  if (!Ctor) return () => {};
  try {
    const obs = new Ctor((records) => {
      const last = records[records.length - 1];
      if (last) onChange(last.state);
    });
    obs.observe('cpu', { sampleInterval: 2000 }).catch(() => {});
    return () => obs.disconnect();
  } catch {
    return () => {};
  }
}
