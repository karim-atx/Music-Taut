/**
 * Camera settings against motion blur (Round 1.5). A long exposure smears a
 * fast hand, and MediaPipe then loses it. Where the camera supports it
 * (checked with getCapabilities(), mostly phones):
 *
 * - **Continuous focus** if the camera offers it, so a hand moving towards
 *   the camera stays sharp.
 * - **At least 24 fps** where the camera can do 30: a camera may lower its
 *   frame rate in dim light to expose longer; a 24 fps floor caps the
 *   exposure at about 42 ms.
 * - **Dev option `?exposure=short`:** manual exposure of 1/120 s, for an A/B
 *   comparison only (manual exposure stops the camera adapting to light).
 *
 * Laptops and desktops are only read, never changed (the camera's own frame
 * rate setting is the user's to choose). After a change, the picture's
 * brightness is measured; if it fell below `minLuma` and by more than
 * `maxDrop`, the change is undone, because a dark image loses hands too.
 *
 * `blurPlan` is pure (unit-tested); `applyBlurSettings` talks to the camera.
 */

/** What the camera reports it can do (the parts used here). */
export interface CameraCaps {
  focusMode?: string[];
  exposureMode?: string[];
  /** Exposure time range in the camera's units (Chrome: 100 µs). */
  exposureTime?: { min?: number; max?: number };
  frameRate?: { min?: number; max?: number };
}

export interface CameraNow {
  focusMode?: string;
  exposureMode?: string;
  exposureTime?: number;
  frameRate?: number;
}

export const BLUR = {
  /** Lowest frame rate asked for where the camera can do 30 (caps the exposure at ~42 ms). */
  minFps: 24,
  /** Manual exposure for `?exposure=short`, in Chrome's 100 µs units (1/120 s). */
  shortExposure: 83,
  /** Undo a change if mean brightness (0..1) ends below this… */
  minLuma: 0.3,
  /** …and fell by more than this share. */
  maxDrop: 0.25,
};

export type BlurStep = { what: string; constraints: Record<string, unknown> };

/** The settings to apply, in order (each tried on its own). */
export function blurPlan(caps: CameraCaps, now: CameraNow, opts: { mobile: boolean; shortExposure: boolean }, cfg = BLUR): BlurStep[] {
  if (!opts.mobile) return [];
  const steps: BlurStep[] = [];
  if (caps.focusMode?.includes('continuous') && now.focusMode !== 'continuous') steps.push({ what: 'focus continuous', constraints: { focusMode: 'continuous' } });
  if ((caps.frameRate?.max ?? 0) >= 30) steps.push({ what: `at least ${cfg.minFps} fps`, constraints: { frameRate: { min: cfg.minFps, ideal: 30 } } });
  if (opts.shortExposure && caps.exposureMode?.includes('manual') && caps.exposureTime) {
    const lo = caps.exposureTime.min ?? 0;
    const hi = caps.exposureTime.max ?? Infinity;
    const time = Math.min(hi, Math.max(lo, cfg.shortExposure));
    steps.push({ what: `manual exposure ${(time / 10).toFixed(1)} ms`, constraints: { exposureMode: 'manual', exposureTime: time } });
  }
  return steps;
}

/** Whether a brightness change is too dark to keep. */
export function tooDark(before: number, after: number, cfg = BLUR): boolean {
  return after < cfg.minLuma && after < before * (1 - cfg.maxDrop);
}

/** A short text of what the camera supports and what was set (readout and recordings). */
export function describeCaps(caps: CameraCaps, now: CameraNow): string {
  const r = (v?: { min?: number; max?: number }) => (v ? `${v.min ?? '?'}–${v.max ?? '?'}` : 'n/a');
  return [
    `focus ${caps.focusMode?.join('/') ?? 'n/a'}${now.focusMode ? ` (${now.focusMode})` : ''}`,
    `exposure ${caps.exposureMode?.join('/') ?? 'n/a'}${now.exposureMode ? ` (${now.exposureMode})` : ''}`,
    `exposure time ${r(caps.exposureTime)}${now.exposureTime !== undefined ? ` (${now.exposureTime})` : ''}`,
    `fps ${r(caps.frameRate)}${now.frameRate !== undefined ? ` (${Math.round(now.frameRate)})` : ''}`,
  ].join(', ');
}

/** Mean brightness of the video picture, 0..1 (a 32×18 sample). */
export function measureLuma(video: HTMLVideoElement): number {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 18;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx || video.videoWidth === 0) return NaN;
  ctx.drawImage(video, 0, 0, 32, 18);
  const d = ctx.getImageData(0, 0, 32, 18).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
  return sum / (d.length / 4) / 255;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Brightness as the median of 5 samples 100 ms apart: one dark frame (a phone
 * camera reconfiguring after a new frame rate shows a few) must not count.
 */
async function steadyLuma(video: HTMLVideoElement): Promise<number> {
  const xs: number[] = [];
  for (let i = 0; i < 5; i++) {
    if (i) await wait(100);
    xs.push(measureLuma(video));
  }
  const ok = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return ok.length ? ok[Math.floor(ok.length / 2)]! : NaN;
}

/**
 * Reads the camera's capabilities and, on phones and tablets, applies the
 * plan one step at a time, undoing a step that leaves the picture too dark.
 * Returns a description for the readout and recordings.
 */
export async function applyBlurSettings(track: MediaStreamTrack, video: HTMLVideoElement, opts: { mobile: boolean; shortExposure: boolean }): Promise<string> {
  const caps = (track.getCapabilities?.() ?? {}) as CameraCaps;
  const now = () => track.getSettings() as CameraNow;
  const before = now();
  const applied: string[] = [];
  for (const step of blurPlan(caps, before, opts)) {
    const prev = now();
    // applyConstraints replaces everything asked before, so the size and shape (upright 3:4) are asked for again, as
    // they are at that moment: the phone may have been turned while this was measuring.
    const asked = (): MediaTrackConstraints => track.getConstraints?.() ?? {};
    const l0 = await steadyLuma(video);
    const base = asked();
    try {
      await track.applyConstraints({ ...base, advanced: [...(base.advanced ?? []), step.constraints] } as MediaTrackConstraints);
    } catch {
      applied.push(`${step.what}: refused`);
      continue;
    }
    // Let the camera settle, then check the picture is still bright enough.
    // Round 2: a phone undid "at least 24 fps" for 0.66 → 0.12, far more than a frame rate can darken a picture: a
    // single frame sampled while the camera was reconfiguring. Now a dark reading must last: sampled again 2 s on.
    await wait(1500);
    let l1 = await steadyLuma(video);
    if (Number.isFinite(l0) && Number.isFinite(l1) && tooDark(l0, l1)) {
      await wait(2000);
      l1 = await steadyLuma(video);
    }
    if (Number.isFinite(l0) && Number.isFinite(l1) && tooDark(l0, l1)) {
      const undo: Record<string, unknown> = {};
      if ('exposureMode' in step.constraints) undo.exposureMode = prev.exposureMode ?? 'continuous';
      if ('frameRate' in step.constraints) undo.frameRate = { ideal: 30 };
      try {
        const latest = asked();
        await track.applyConstraints({ ...latest, advanced: [...(latest.advanced ?? []).filter((c) => JSON.stringify(c) !== JSON.stringify(step.constraints)), undo] } as MediaTrackConstraints);
      } catch {
        /* keep going */
      }
      applied.push(`${step.what}: undone (too dark: ${l0.toFixed(2)} → ${l1.toFixed(2)})`);
    } else applied.push(step.what);
  }
  const text = `${describeCaps(caps, now())}${opts.mobile ? `; set: ${applied.length ? applied.join(', ') : 'nothing needed'}` : '; laptop: not changed'}`;
  console.info(`Camera: ${text}`);
  return text;
}
