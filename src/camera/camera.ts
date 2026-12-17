/**
 * Camera access: permission, getUserMedia and the per-frame callback.
 * Video stays in this browser tab; nothing is sent anywhere.
 */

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
  stop(): void;
}

/** Phones and tablets stay at 30 fps to save power and heat (PLAN.md, Latency). */
export function prefersLowFrameRate(): boolean {
  return window.matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;
}

/**
 * 1280×720, 60 fps where the camera offers it and at least 30 fps.
 * Phones and tablets ask for 30 fps (PLAN.md: phones stay at 30 to save power and heat).
 * `strict: false` drops the 30 fps minimum, for cameras that cannot reach it.
 */
export function videoConstraints(lowFrameRate: boolean, strict = true): MediaTrackConstraints {
  return {
    facingMode: 'user',
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: lowFrameRate ? { ideal: 30 } : strict ? { ideal: 60, min: 30 } : { ideal: 60 },
  };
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

export async function startCamera(video: HTMLVideoElement): Promise<CameraSession> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new CameraError('unsupported', 'This browser cannot use the camera here. Use an up-to-date browser over https.');
  }
  let stream: MediaStream;
  const low = prefersLowFrameRate();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(low), audio: false });
  } catch (err) {
    // A camera that cannot do 30 fps rejects the minimum: try again without it.
    if (!(err instanceof DOMException && err.name === 'OverconstrainedError')) throw toCameraError(err);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(low, false), audio: false });
    } catch (err2) {
      throw toCameraError(err2);
    }
  }
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  if (video.videoWidth === 0) {
    await new Promise<void>((resolve) => video.addEventListener('loadedmetadata', () => resolve(), { once: true }));
  }
  const settings = stream.getVideoTracks()[0]?.getSettings() ?? {};
  const session: CameraSession = {
    video,
    stream,
    width: video.videoWidth,
    height: video.videoHeight,
    async lowerResolution() {
      const track = stream.getVideoTracks()[0];
      if (!track) return;
      await track.applyConstraints({
        ...videoConstraints(low, false),
        width: { ideal: LOW_RESOLUTION.width },
        height: { ideal: LOW_RESOLUTION.height },
      });
      // The video element reports the new size once the next frame arrives.
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.addEventListener('resize', done, { once: true });
        setTimeout(done, 1000);
      });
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
 * Calls `onFrame` once per new camera frame, using requestVideoFrameCallback
 * where available (falls back to requestAnimationFrame). Returns a stop function.
 */
export function onEachVideoFrame(video: HTMLVideoElement, onFrame: (nowMs: number) => void): () => void {
  let stopped = false;
  if ('requestVideoFrameCallback' in video) {
    let handle = 0;
    const tick = (now: number) => {
      if (stopped) return;
      onFrame(now);
      handle = video.requestVideoFrameCallback(tick);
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
    if (v.currentTime !== lastTime) {
      lastTime = v.currentTime;
      onFrame(now);
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}
