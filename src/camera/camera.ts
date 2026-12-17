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
  stop(): void;
}

/** Phones and tablets stay at 30 fps to save power and heat (PLAN.md, Latency). */
export function prefersLowFrameRate(): boolean {
  return window.matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;
}

export function videoConstraints(lowFrameRate: boolean): MediaTrackConstraints {
  return {
    facingMode: 'user',
    width: { ideal: 1280 },
    height: { ideal: 720 },
    // "ideal" means: 60 fps if the camera offers it, otherwise the closest it has (usually 30).
    frameRate: { ideal: lowFrameRate ? 30 : 60 },
  };
}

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
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraints(prefersLowFrameRate()),
      audio: false,
    });
  } catch (err) {
    throw toCameraError(err);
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
