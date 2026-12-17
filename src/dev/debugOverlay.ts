/** Debug readout: tracking frame rate and detection time (PLAN.md, Latency). */

export class FrameStats {
  private times: number[] = [];
  private detections: number[] = [];

  /** Call once per processed camera frame. */
  add(nowMs: number, detectionMs?: number): void {
    this.times.push(nowMs);
    while (this.times.length > 0 && nowMs - this.times[0]! > 1000) this.times.shift();
    if (detectionMs !== undefined) {
      this.detections.push(detectionMs);
      if (this.detections.length > 30) this.detections.shift();
    }
  }

  reset(): void {
    this.times = [];
    this.detections = [];
  }

  /** Frames processed in the last second. */
  get fps(): number {
    return this.times.length;
  }

  /** Mean detection time over the last 30 frames, in ms. */
  get detectionMs(): number | null {
    if (this.detections.length === 0) return null;
    return this.detections.reduce((a, b) => a + b, 0) / this.detections.length;
  }
}

export interface DebugInfo {
  mode: string;
  fps: number;
  detectionMs: number | null;
  hands: number;
  source?: string;
  delegate?: string;
}

export function formatDebug(info: DebugInfo): string {
  const det = info.detectionMs === null ? '–' : `${info.detectionMs.toFixed(1)} ms`;
  return [
    `${info.mode.toUpperCase()}`,
    `${info.fps} fps`,
    `detect ${det}`,
    `hands ${info.hands}`,
    info.source,
    info.delegate,
  ]
    .filter(Boolean)
    .join(' · ');
}
