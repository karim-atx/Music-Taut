/**
 * Camera access: permission, getUserMedia and the per-frame callback.
 * Video stays in this browser tab; nothing is sent anywhere.
 */

import { FAR_SIZE } from './farSize';

export type CameraErrorKind = 'blocked' | 'not-found' | 'in-use' | 'unsupported' | 'other';

export class CameraError extends Error {
  constructor(
    readonly kind: CameraErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export interface CameraSession {
  video: HTMLVideoElement;
  stream: MediaStream;
  width: number;
  height: number;
  /** Frame rate the camera actually delivers, if the browser reports it. */
  frameRate?: number;
  /** Switches the camera to a lower resolution; width and height update when the camera has switched. */
  lowerResolution(): Promise<void>;
  /**
   * A larger picture for a far player, or the usual one again (farSize.ts). Waits its turn behind rotations. False if
   * the camera did not give it, or gave another part of the view (strings would move): then the usual size is back.
   */
  setLarge(large: boolean): Promise<boolean>;
  /** What the camera reports right now (track.getSettings()). */
  settings(): { width?: number; height?: number; frameRate?: number };
  /** Set when the camera was too slow at 1280×720 and switched down (see checkFrameRate). */
  startupNote?: string;
  /**
   * Asks the camera for a portrait or landscape image to match the screen
   * (phones and tablets), without stopping the stream. Width and height
   * update when the camera has switched. If the image comes back the other way
   * round, it asks once with the sides swapped (swapAxes). Calls run one after
   * another; the newest wins.
   */
  setOrientation(portrait: boolean): Promise<void>;
  /** Which camera this is, as the browser names it (remembered for next time), or null if it doesn't say. */
  deviceId: string | null;
  /** Shown like a mirror: every camera but one on the back of a phone or tablet. */
  mirrored: boolean;
  /** True if the image is taller than wide. */
  readonly portrait: boolean;
  stop(): void;
}

/** Phones and tablets stay at 30 fps to save power and heat (PLAN.md, Latency). */
export function prefersLowFrameRate(): boolean {
  return window.matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;
}

/**
 * 1280×720, 60 fps where the camera offers it and at least 30 fps.
 * Phones and tablets ask for 30 fps (PLAN.md: phones stay at 30 to save power and heat).
 * Upright (portrait) asks for 3:4, e.g. 960×1280: front cameras are 4:3, so a 9:16 picture would cut a quarter of
 * the sensor's width, and upright that width is what both hands need. Sideways stays 16:9.
 * `strict: false` drops the 30 fps minimum, for cameras that cannot reach it. `deviceId`: that camera and no other.
 */
export function videoConstraints(lowFrameRate: boolean, strict = true, portrait = false, size: { width: number; height: number } = { width: 1280, height: 720 }, deviceId: string | null = null): MediaTrackConstraints {
  const long = Math.max(size.width, size.height);
  const short = Math.min(size.width, size.height);
  const portraitWidth = Math.round((long * 3) / 4);
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }),
    width: { ideal: portrait ? portraitWidth : long },
    height: { ideal: portrait ? long : short },
    aspectRatio: { ideal: portrait ? 3 / 4 : long / short },
    frameRate: lowFrameRate ? { ideal: 30 } : strict ? { ideal: 60, min: 30 } : { ideal: 60 },
  };
}

/**
 * The same request with width and height swapped. Phones differ in what an upright request means: some browsers read
 * it as the picture they deliver, others (iPhone Safari has done both) as the sensor's, which lies sideways, and then
 * turn the result, so "3:4 upright" comes back as a strongly cropped 4:3 landscape image.
 */
export function swapAxes(c: MediaTrackConstraints): MediaTrackConstraints {
  const ratio = (c.aspectRatio as ConstrainDoubleRange | undefined)?.ideal;
  const out: MediaTrackConstraints = { ...c };
  if (c.height !== undefined) out.width = c.height;
  if (c.width !== undefined) out.height = c.width;
  if (ratio) out.aspectRatio = { ideal: 1 / ratio };
  return out;
}

/** True when a phone or tablet screen is taller than wide (the camera should match it). */
export function screenIsPortrait(): boolean {
  return prefersLowFrameRate() && window.matchMedia('(orientation: portrait)').matches;
}

/** True if the camera's measured frame rate at 1280×720 is too low to keep (under 15 fps). */
export function shouldStartLower(measuredFps: number): boolean {
  return measuredFps > 0 && measuredFps < 15;
}

/** The lower resolution used when hand detection is too slow. */
export const LOW_RESOLUTION = { width: 640, height: 480 } as const;

function toCameraError(err: unknown): CameraError {
  const name = err instanceof DOMException ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new CameraError('blocked', 'Camera access is blocked. Allow the camera for this site in your browser settings, then reload.');
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new CameraError('not-found', 'No camera found. Plug in a webcam, then try again.');
    case 'NotReadableError':
    case 'AbortError':
      return new CameraError('in-use', 'The camera is being used by another app. Close it, then try again.');
    default:
      return new CameraError('other', `The camera could not start (${err instanceof Error ? err.message : String(err)}).`);
  }
}

/**
 * Dev A/B (`?res=480|720|1080`): the camera size asked for at start
 * (recognition audit: comparing processed fps and finger accuracy per
 * device). Default 1280×720.
 */
export function startSize(search = typeof location === 'undefined' ? '' : location.search): { width: number; height: number } {
  const res = new URLSearchParams(search).get('res');
  if (res === '480') return { ...LOW_RESOLUTION };
  if (res === '1080') return { width: 1920, height: 1080 };
  return { width: 1280, height: 720 };
}

/** Plays the camera stream and waits for its first picture (at most 15 s: a camera held by another app may send none). */
async function firstPicture(video: HTMLVideoElement): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new CameraError('in-use', 'The camera sends no picture. Close other apps that use it, then try again.')), 15_000);
  });
  const picture = (async () => {
    await video.play();
    if (video.videoWidth === 0) await new Promise<void>((resolve) => video.addEventListener('loadedmetadata', () => resolve(), { once: true }));
  })();
  try {
    await Promise.race([picture, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Is it a camera on the back of a phone or tablet? Its picture is shown as it is; a mirrored view of what is behind the
 * phone would be confusing. The browser usually says (facingMode); if not, the camera's name does. Webcams are mirrored.
 */
export function isBackCamera(facingMode: string | undefined, label: string): boolean {
  if (facingMode) return facingMode === 'environment';
  return /\b(back|rear|environment)\b/i.test(label);
}

export interface CameraChoice {
  id: string;
  name: string;
}

/** The cameras to choose from. Browsers give their names only once the camera has been allowed. */
export async function listCameras(): Promise<CameraChoice[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d, i) => ({ id: d.deviceId, name: d.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '') || `Camera ${i + 1}` }));
  } catch {
    return [];
  }
}

/**
 * Starts the camera. `deviceId`: this one; if it is gone or busy, the usual front camera instead, unless `only` (switching
 * cameras: then the caller goes back to the one before).
 */
export async function startCamera(video: HTMLVideoElement, choice: { deviceId?: string | null; only?: boolean } = {}): Promise<CameraSession> {
  const { deviceId = null, only = false } = choice;
  if (!deviceId || only) return openCamera(video, deviceId);
  try {
    return await openCamera(video, deviceId);
  } catch (err) {
    // Gone, or held by another app: the front camera instead, since the choice of cameras only shows while playing.
    if (err instanceof CameraError && err.kind === 'blocked') throw err;
    return openCamera(video, null);
  }
}

async function openCamera(video: HTMLVideoElement, deviceId: string | null): Promise<CameraSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new CameraError('unsupported', 'This browser cannot use the camera here. Use an up-to-date browser over https.');
  }
  let stream: MediaStream;
  const low = prefersLowFrameRate();
  const startPortrait = screenIsPortrait();
  let size: { width: number; height: number } = startSize();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(low, true, startPortrait, size, deviceId), audio: false });
  } catch (err) {
    // A camera that cannot do 30 fps rejects the minimum: try again without it.
    if (!(err instanceof DOMException && err.name === 'OverconstrainedError')) throw toCameraError(err);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(low, false, startPortrait, size, deviceId), audio: false });
    } catch (err2) {
      throw toCameraError(err2);
    }
  }
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  try {
    await firstPicture(video);
  } catch (err) {
    // The camera is already on here: switch it off again, or every "Try again" would leave one more running.
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
    throw err instanceof CameraError ? err : toCameraError(err);
  }
  const settings = stream.getVideoTracks()[0]?.getSettings() ?? {};
  const waitForResize = () =>
    new Promise<void>((resolve) => {
      const done = () => resolve();
      video.addEventListener('resize', done, { once: true });
      setTimeout(done, 1000);
    });
  /** The orientation last asked for (null: the last request failed), and the newest one wanted. */
  let asked: boolean | null = startPortrait;
  let wanted = startPortrait;
  /** Per orientation: whether this phone needs the sides swapped, and whether neither way gave a matching image. */
  const swapped = { portrait: false, landscape: false };
  const hopeless = { portrait: false, landscape: false };
  let turning: Promise<void> = Promise.resolve();
  const keyOf = (p: boolean) => (p ? 'portrait' : 'landscape');
  /** Whether the image is the way round that is wanted (a square one always is). */
  const matches = (p: boolean) => video.videoWidth === video.videoHeight || video.videoHeight > video.videoWidth === p;
  const ask = async (track: MediaStreamTrack, p: boolean) => {
    const c = videoConstraints(low, false, p, size, deviceId);
    // applyConstraints replaces everything asked before, so the focus and frame rate settings of camera/blur.ts are
    // asked for again; after the size, because Chrome ignores a new size that comes together with a focus setting.
    const advanced = track.getConstraints?.().advanced;
    const turned = swapped[keyOf(p)] ? swapAxes(c) : c;
    await track.applyConstraints(turned);
    if (advanced?.length) await track.applyConstraints({ ...turned, advanced }).catch(() => {});
  };
  const waitForMatch = async (p: boolean, ms = 1000) => {
    for (let i = 0; i < ms / 50 && !matches(p); i++) await new Promise((r) => setTimeout(r, 50));
    return matches(p);
  };
  const turn = async (p: boolean) => {
    const track = stream.getVideoTracks()[0];
    const key = keyOf(p);
    if (!track || (asked === p && (matches(p) || hopeless[key]))) return;
    try {
      // A camera that is turning can take a while; swapping the sides too early would turn it back for a moment.
      let patience = 1000;
      if (asked !== p) {
        asked = p;
        patience = 2500;
        await ask(track, p);
      }
      if (!(await waitForMatch(p, patience)) && !hopeless[key] && low && wanted === p) {
        swapped[key] = !swapped[key];
        await ask(track, p);
        if (!(await waitForMatch(p)) && wanted === p) {
          // Neither way: back to the plain request; the view copes with the image as it is (tracking/coords.ts).
          hopeless[key] = true;
          swapped[key] = !swapped[key];
          await ask(track, p);
        }
      }
    } catch (err) {
      asked = null; // the next rotation asks again
      throw err;
    } finally {
      if (video.videoWidth > 0) {
        session.width = video.videoWidth;
        session.height = video.videoHeight;
      }
    }
  };
  /** The size this camera started with. */
  const usual = size;
  const resize = async (large: boolean): Promise<boolean> => {
    const track = stream.getVideoTracks()[0];
    const next = large ? FAR_SIZE.large : usual;
    // Not on a camera already lowered for being slow.
    if (!track || size === next || (large && size !== usual)) return size === next;
    const area = () => video.videoWidth * video.videoHeight;
    const ratio = () => video.videoWidth / video.videoHeight;
    const before = { area: area(), ratio: ratio() };
    const change = async (to: typeof size, done: () => boolean) => {
      size = to;
      await ask(track, wanted);
      for (let i = 0; i < 50 && !done(); i++) await new Promise((r) => setTimeout(r, 50));
    };
    let ok = false;
    try {
      await change(next, () => (large ? area() > before.area * 1.2 : area() < before.area * 0.9));
      // Another shape is another part of the view, unless the phone was turned meanwhile (the next in the queue sees to it).
      ok = !large || (area() > before.area * 1.2 && Math.abs(ratio() / before.ratio - 1) < 0.03);
    } catch {
      // Refused: the usual size is asked for again below.
    }
    if (!ok) await change(usual, () => area() <= before.area * 1.05).catch(() => {});
    if (video.videoWidth > 0) {
      session.width = video.videoWidth;
      session.height = video.videoHeight;
    }
    return ok;
  };
  const session: CameraSession = {
    video,
    stream,
    width: video.videoWidth,
    height: video.videoHeight,
    deviceId: settings.deviceId ?? deviceId,
    mirrored: !isBackCamera(settings.facingMode, stream.getVideoTracks()[0]?.label ?? ''),
    settings() {
      const s = stream.getVideoTracks()[0]?.getSettings() ?? {};
      const out: { width?: number; height?: number; frameRate?: number } = {};
      if (typeof s.width === 'number') out.width = s.width;
      if (typeof s.height === 'number') out.height = s.height;
      if (typeof s.frameRate === 'number') out.frameRate = s.frameRate;
      return out;
    },
    get portrait() {
      return session.height > session.width;
    },
    setOrientation(wantPortrait) {
      wanted = wantPortrait;
      turning = turning.catch(() => {}).then(() => turn(wanted));
      return turning;
    },
    setLarge(large) {
      const run = turning.catch(() => {}).then(() => resize(large));
      turning = run.then(() => {});
      return run;
    },
    async lowerResolution() {
      const track = stream.getVideoTracks()[0];
      if (!track) return;
      size = { ...LOW_RESOLUTION };
      await ask(track, wanted);
      // The video element reports the new size once the next frame arrives.
      await waitForResize();
      session.width = video.videoWidth;
      session.height = video.videoHeight;
      const s = track.getSettings();
      if (typeof s.frameRate === 'number') session.frameRate = s.frameRate;
    },
    stop() {
      for (const track of stream.getTracks()) track.stop();
      video.srcObject = null;
    },
  };
  if (typeof settings.frameRate === 'number') session.frameRate = settings.frameRate;
  return session;
}

/**
 * Some webcams only manage 8–10 fps at 1280×720 (uncompressed over USB 2.0)
 * but 30 fps at 640×480. Measures what the camera really delivers and, if
 * 1280×720 is under 15 fps, switches to 640×480. Runs in the background after
 * the app has started, so it never delays the first hand. Returns true if it
 * switched.
 */
export async function checkFrameRate(session: CameraSession): Promise<boolean> {
  if (Math.max(session.width, session.height) < 1280) return false;
  // A camera that turns meanwhile (the phone was rotated) stands still for a moment, which is not a slow camera.
  let fps = 0;
  for (let i = 0; i < 3; i++) {
    const before = session.video.videoWidth;
    fps = await measureFrameRate(session.video);
    if (session.video.videoWidth === before) break;
  }
  if (!shouldStartLower(fps)) return false;
  await session.lowerResolution();
  const lowFps = await measureFrameRate(session.video);
  session.startupNote = `1280×720 gave ${fps.toFixed(1)} fps, switched to ${session.width}×${session.height} (${lowFps.toFixed(1)} fps)`;
  console.info(`Camera: ${session.startupNote}.`);
  return true;
}

/** Counts new camera frames for `ms` after a short settling time; returns frames per second. */
export function measureFrameRate(video: HTMLVideoElement, ms = 1200, settleMs = 300): Promise<number> {
  return new Promise((resolve) => {
    let count = 0;
    let start = 0;
    const stop = onEachVideoFrame(video, (now) => {
      if (start === 0) {
        start = now + settleMs;
        return;
      }
      if (now < start) return;
      count++;
      if (now - start >= ms) {
        stop();
        resolve((count * 1000) / (now - start));
      }
    });
    // Camera stalled completely: give up after a while.
    setTimeout(() => {
      stop();
      resolve(start && performance.now() > start ? (count * 1000) / (performance.now() - start) : 0);
    }, ms + settleMs + 1500);
  });
}

/**
 * Calls `onFrame` once per new camera frame, using requestVideoFrameCallback
 * where available (falls back to requestAnimationFrame). Returns a stop function.
 */
export function onEachVideoFrame(video: HTMLVideoElement, onFrame: (nowMs: number, captureMs?: number) => void): () => void {
  let stopped = false;
  if ('requestVideoFrameCallback' in video) {
    let handle = 0;
    const tick = (now: number, meta?: { captureTime?: number }) => {
      if (stopped) return;
      // The next frame is asked for first, so an error in onFrame never stops the loop.
      handle = video.requestVideoFrameCallback(tick);
      // captureTime: when the camera captured the frame (performance clock; Chrome, for camera streams). Values in
      // the future, or over 500 ms old (another clock), are treated as missing (QA round 2, vision F6).
      const capture = meta?.captureTime;
      try {
        onFrame(now, typeof capture === 'number' && capture > 0 && capture <= now && now - capture < 500 ? capture : undefined);
      } catch (err) {
        console.warn('A camera frame could not be handled.', err);
      }
    };
    handle = video.requestVideoFrameCallback(tick);
    return () => {
      stopped = true;
      video.cancelVideoFrameCallback(handle);
    };
  }
  let lastTime = -1;
  let raf = 0;
  const tick = (now: number) => {
    if (stopped) return;
    const v = video as HTMLVideoElement;
    raf = requestAnimationFrame(tick);
    if (v.currentTime !== lastTime) {
      lastTime = v.currentTime;
      try {
        onFrame(now);
      } catch (err) {
        console.warn('A camera frame could not be handled.', err);
      }
    }
  };
  raf = requestAnimationFrame(tick);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}
