/**
 * Responsiveness of the live loop (Round 1.5): camera frame → worker →
 * detection → main thread → screen. Kept for the last 10 s for the readout,
 * and saved per frame in recordings (`LandmarkFrame.loop`), so a slow moment
 * can be put down to its cause:
 * - lag: camera frame to result on the main thread;
 * - worker: the worker's own time for the frame (detection, crops);
 * - main: the main thread's time for the result (tracking, gestures, strings);
 * - skipped: camera frames dropped while the worker was busy;
 * - long tasks: main-thread tasks over 50 ms (PerformanceObserver 'longtask',
 *   where supported), e.g. garbage collection or a slow draw;
 * - drawn fps vs detections per second;
 * - re-find crops searched and hands they found (refind.ts).
 */
export interface FrameLoop {
  /** Camera frame to result on the main thread, ms. */
  lagMs: number;
  /** Worker time for the frame, ms. */
  workerMs?: number;
  /** Main-thread time to handle the result, ms. */
  mainMs: number;
  /** Camera frames skipped since the previous processed one (worker busy). */
  skipped: number;
  /** Re-find crops searched and hands found on this frame. */
  refind?: { crops: number; found: number; ms: number };
}

const WINDOW_MS = 10_000;

export class LoopStats {
  private frames: { t: number; f: FrameLoop }[] = [];
  private draws: number[] = [];
  private longTasks: { t: number; ms: number }[] = [];
  private observer: PerformanceObserver | null = null;
  private skippedSince = 0;
  /** Totals since start. */
  totals = { longTasks: 0, longestTaskMs: 0, crops: 0, refound: 0 };

  /** Starts watching main-thread long tasks (where the browser supports it). */
  watchLongTasks(): void {
    if (this.observer || typeof PerformanceObserver !== 'function') return;
    if (!PerformanceObserver.supportedEntryTypes?.includes('longtask')) return;
    this.observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        this.longTasks.push({ t: e.startTime, ms: e.duration });
        this.totals.longTasks++;
        this.totals.longestTaskMs = Math.max(this.totals.longestTaskMs, e.duration);
      }
    });
    this.observer.observe({ type: 'longtask', buffered: false });
  }

  get watchingLongTasks(): boolean {
    return this.observer !== null;
  }

  /** A camera frame skipped because the worker was busy. */
  skip(): void {
    this.skippedSince++;
  }

  /** A processed frame; returns its loop record (for the recording). */
  frame(now: number, f: Omit<FrameLoop, 'skipped'>): FrameLoop {
    const rec: FrameLoop = { ...f, skipped: this.skippedSince };
    this.skippedSince = 0;
    this.frames.push({ t: now, f: rec });
    if (f.refind) {
      this.totals.crops += f.refind.crops;
      this.totals.refound += f.refind.found;
    }
    this.prune(now);
    return rec;
  }

  /** The screen drew a frame. */
  draw(now: number): void {
    this.draws.push(now);
    this.prune(now);
  }

  private prune(now: number): void {
    const from = now - WINDOW_MS;
    while (this.frames.length && this.frames[0]!.t < from) this.frames.shift();
    while (this.draws.length && this.draws[0]! < from) this.draws.shift();
    while (this.longTasks.length && this.longTasks[0]!.t < from) this.longTasks.shift();
  }

  /** Summary of the last 10 s. */
  summary(now: number): LoopSummary {
    this.prune(now);
    const q = (xs: number[], p: number) => {
      if (!xs.length) return NaN;
      const s = [...xs].sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
    };
    const span = (xs: number[]) => (xs.length > 1 ? (xs[xs.length - 1]! - xs[0]!) / 1000 : 0);
    const ft = this.frames.map((x) => x.t);
    return {
      drawFps: span(this.draws) ? (this.draws.length - 1) / span(this.draws) : 0,
      detectFps: span(ft) ? (ft.length - 1) / span(ft) : 0,
      lagP50: q(this.frames.map((x) => x.f.lagMs), 0.5),
      lagP90: q(this.frames.map((x) => x.f.lagMs), 0.9),
      workerP90: q(this.frames.filter((x) => x.f.workerMs !== undefined).map((x) => x.f.workerMs!), 0.9),
      mainP90: q(this.frames.map((x) => x.f.mainMs), 0.9),
      skipped: this.frames.reduce((s, x) => s + x.f.skipped, 0),
      longTasks: this.longTasks.length,
      longestTaskMs: this.longTasks.reduce((m, x) => Math.max(m, x.ms), 0),
      crops: this.frames.reduce((s, x) => s + (x.f.refind?.crops ?? 0), 0),
      refound: this.frames.reduce((s, x) => s + (x.f.refind?.found ?? 0), 0),
    };
  }

  reset(): void {
    this.frames = [];
    this.draws = [];
    this.longTasks = [];
    this.skippedSince = 0;
    this.totals = { longTasks: 0, longestTaskMs: 0, crops: 0, refound: 0 };
  }
}

export interface LoopSummary {
  drawFps: number;
  detectFps: number;
  lagP50: number;
  lagP90: number;
  workerP90: number;
  mainP90: number;
  skipped: number;
  longTasks: number;
  longestTaskMs: number;
  crops: number;
  refound: number;
}

/** One readout line: `draw 60 fps · det 13/s · lag 95/140 ms · worker 70 · main 1.2 · long 1 (62 ms) · refind 4/9`. */
export function formatLoop(s: LoopSummary, watchingLongTasks: boolean): string {
  const r = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '–');
  return [
    `draw ${r(s.drawFps)} fps`,
    `det ${r(s.detectFps, 1)}/s`,
    `lag ${r(s.lagP50)}/${r(s.lagP90)} ms`,
    `worker ${r(s.workerP90)}`,
    `main ${r(s.mainP90, 1)}`,
    `skipped ${s.skipped}`,
    watchingLongTasks ? `long ${s.longTasks}${s.longTasks ? ` (${r(s.longestTaskMs)} ms)` : ''}` : 'long n/a',
    `refind ${s.refound}/${s.crops}`,
  ].join(' · ');
}
