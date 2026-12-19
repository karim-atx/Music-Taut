/**
 * Debug readout: frame rates and time per stage (PLAN.md, Latency).
 * Pure logic (no DOM), so it is unit-tested.
 */

/** Counts events in the last second. */
export class RateCounter {
  private times: number[] = [];

  add(nowMs: number): void {
    this.times.push(nowMs);
    while (this.times.length > 0 && nowMs - this.times[0]! > 1000) this.times.shift();
  }

  reset(): void {
    this.times = [];
  }

  /** Events in the last second (up to the latest one added). */
  get rate(): number {
    return this.times.length;
  }
}

/** Mean of the last `size` values. */
export class RollingMean {
  private values: number[] = [];

  constructor(private readonly size = 30) {}

  add(value: number): void {
    this.values.push(value);
    if (this.values.length > this.size) this.values.shift();
  }

  reset(): void {
    this.values = [];
  }

  get mean(): number | null {
    if (this.values.length === 0) return null;
    return this.values.reduce((a, b) => a + b, 0) / this.values.length;
  }
}

export class FrameStats {
  private readonly tracked = new RateCounter();
  private readonly camera = new RateCounter();
  private readonly detection = new RollingMean();
  private readonly lag = new RollingMean();
  private readonly drawing = new RollingMean(60);

  /** Call once per hand tracking result (or replayed frame). */
  add(nowMs: number, detectionMs?: number): void {
    this.tracked.add(nowMs);
    if (detectionMs !== undefined) this.detection.add(detectionMs);
  }

  /** Call once per new camera frame, whether or not it gets detected. */
  addCameraFrame(nowMs: number): void {
    this.camera.add(nowMs);
  }

  /** Time from a camera frame arriving to its hands being ready, in ms. */
  addLag(ms: number): void {
    this.lag.add(ms);
  }

  /** Time spent drawing one screen frame, in ms. */
  addDraw(ms: number): void {
    this.drawing.add(ms);
  }

  reset(): void {
    this.tracked.reset();
    this.camera.reset();
    this.detection.reset();
    this.lag.reset();
    this.drawing.reset();
  }

  /** Hand tracking results in the last second. */
  get fps(): number {
    return this.tracked.rate;
  }

  /** Camera frames in the last second. */
  get cameraFps(): number {
    return this.camera.rate;
  }

  /** Mean detection time over the last 30 frames, in ms. */
  get detectionMs(): number | null {
    return this.detection.mean;
  }

  /** Mean camera-frame-to-hands time over the last 30 frames, in ms. */
  get lagMs(): number | null {
    return this.lag.mean;
  }

  /** Mean draw time over the last 60 screen frames, in ms. */
  get drawMs(): number | null {
    return this.drawing.mean;
  }
}

export interface DebugInfo {
  mode: string;
  /** Processed frames per second: frames that got a hand tracking result. */
  fps: number;
  /** Camera frames per second, counted with requestVideoFrameCallback (live only). */
  cameraFps?: number;
  /** Hand frames rejected as bad since start. */
  rejected?: number;
  /** Hands lost while moving fast and not found again (recognition audit). */
  lostFast?: number;
  detectionMs: number | null;
  lagMs?: number | null;
  drawMs?: number | null;
  hands: number;
  /** Hands shown that are coasting (briefly lost, predicted). */
  coasting?: number;
  /** Image size and frame rate: what the camera reports (live) or the recording's source (replay). */
  source?: string;
  delegate?: string;
  /** Where detection runs: 'worker' or 'main'. */
  thread?: string;
  /** Most hands the tracker looks for. */
  maxHands?: number;
  /** Time of the last pose run (only while more than 2 hands are in view). */
  poseMs?: number;
  /** People on camera (hands grouped into people). */
  people?: number;
  /** Each hand's orientation (dev): e.g. "A palm +0.82 B side -0.10". */
  orient?: string;
  /** Each hand's size as a share of the frame, and the far-away zoom: e.g. "A 14% B 3% zoom · zoom 30%". */
  size?: string;
  /** The tracking configuration when not the default (?config=, ?mech=; tracking/profiles.ts), e.g. "baseline +refindCrops". */
  config?: string;
}

const ms = (v: number | null) => (v === null ? '–' : `${v.toFixed(1)} ms`);

/**
 * One line, e.g.
 * `LIVE · cam 30 fps · processed 30 fps · detect 21.4 ms · lag 26.0 ms · render 3.2 ms · hands 2 · rejected 0 · 1280×720 @30 mirrored · GPU worker`
 *
 * - cam: new camera frames per second.
 * - processed: frames that got a hand tracking result per second.
 * - detect: time MediaPipe takes per frame; lag: camera frame to hands ready.
 * - render: time to draw one screen frame.
 */
export function formatDebug(info: DebugInfo): string {
  const where = [info.delegate, info.thread].filter(Boolean).join(' ');
  return [
    `${info.mode.toUpperCase()}`,
    info.cameraFps !== undefined ? `cam ${info.cameraFps} fps` : '',
    `processed ${info.fps} fps`,
    `detect ${ms(info.detectionMs)}`,
    info.lagMs !== undefined ? `lag ${ms(info.lagMs)}` : '',
    info.drawMs !== undefined ? `render ${ms(info.drawMs)}` : '',
    info.coasting ? `hands ${info.hands} (${info.coasting} coasting)` : `hands ${info.hands}`,
    info.maxHands !== undefined ? `max ${info.maxHands}` : '',
    info.people !== undefined && info.people > 1 ? `people ${info.people}` : '',
    info.orient ? `orient ${info.orient}` : '',
    info.size ? `size ${info.size}` : '',
    info.poseMs !== undefined ? `pose ${ms(info.poseMs)}` : '',
    info.rejected !== undefined ? `rejected ${info.rejected}` : '',
    info.lostFast !== undefined ? `lost fast ${info.lostFast}` : '',
    info.config ? `config ${info.config}` : '',
    info.source,
    where,
  ]
    .filter(Boolean)
    .join(' · ');
}
