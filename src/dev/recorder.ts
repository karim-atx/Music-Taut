/**
 * Landmark recorder: collects frames while you perform and saves them as a
 * JSON file (see recordingFormat.ts). The file goes straight to your downloads.
 */
import type { FrameLoop } from './loopStats';
import type { FrameLabel, HandFrame, LandmarkFrame, PoseFrame, SourceInfo } from '../tracking/types';
import type { PlayAction } from '../gestures/pipeline';
import type { DecisionLogInfo, FrameDecision, WrongInstrumentLabel } from './decisionLog';
import {
  RECORDING_FORMAT,
  RECORDING_VERSION,
  localIsoString,
  recordingFileName,
  type LandmarkRecording,
} from './recordingFormat';

export class LandmarkRecorder {
  private frames: LandmarkFrame[] = [];
  private startMs = 0;
  private startDate: Date | null = null;
  private source: SourceInfo | null = null;
  /** Labels each frame from its time in the recording, ms (the pinch test sets it); null for none. */
  labelAt: ((elapsedMs: number) => FrameLabel | null) | null = null;
  /** The decision log, while it is on. */
  private log: DecisionLogInfo | null = null;
  private lastSize = '';
  private lastScreen = '';

  /** True while decisions are logged with the frames. */
  get logsDecisions(): boolean {
    return this.log !== null;
  }

  get isRecording(): boolean {
    return this.startDate !== null;
  }

  get frameCount(): number {
    return this.frames.length;
  }

  /** Elapsed ms since start, or 0 when not recording. */
  elapsed(nowMs: number): number {
    return this.isRecording ? nowMs - this.startMs : 0;
  }

  /**
   * `decisions`: also log every decision (dev/decisionLog.ts), with these
   * settings. Frame times are then kept exact (not rounded), because they
   * are the play pipeline's own times and a replay must get the same numbers.
   */
  start(source: SourceInfo, nowMs: number, date = new Date(), decisions?: { settings: Record<string, unknown> }): void {
    this.frames = [];
    this.startMs = nowMs;
    this.startDate = date;
    this.source = { ...source };
    this.labelAt = null;
    this.log = decisions ? { version: 1, settings: decisions.settings, actions: [], wrongInstrument: [] } : null;
    this.lastSize = `${source.width}x${source.height}`;
    this.lastScreen = '';
  }

  /** Adds one camera frame. Frames with no hands are kept too, so timing is exact. */
  add(
    hands: readonly HandFrame[],
    nowMs: number,
    detectionMs?: number,
    poses?: readonly PoseFrame[] | null,
    extra: { size?: { width: number; height: number }; screen?: { width: number; height: number; margin: number } | null; decision?: FrameDecision; loop?: FrameLoop } = {},
  ): void {
    if (!this.isRecording) return;
    const t = nowMs - this.startMs;
    const frame: LandmarkFrame = { t: this.log ? t : Math.round(t * 10) / 10, hands: [...hands] };
    if (detectionMs !== undefined) frame.detectionMs = Math.round(detectionMs * 10) / 10;
    if (poses) frame.poses = [...poses];
    const label = this.labelAt?.(frame.t);
    if (label) frame.label = label;
    if (extra.size) {
      const key = `${extra.size.width}x${extra.size.height}`;
      if (key !== this.lastSize) frame.size = { ...extra.size };
      this.lastSize = key;
    }
    if (this.log && extra.screen !== undefined) {
      const key = JSON.stringify(extra.screen);
      if (key !== this.lastScreen) frame.screen = extra.screen ? { ...extra.screen } : null;
      this.lastScreen = key;
    }
    if (this.log && extra.decision) frame.decision = extra.decision;
    if (extra.loop) {
      const r1 = (x: number) => Math.round(x * 10) / 10;
      const loop: FrameLoop = { lagMs: r1(extra.loop.lagMs), mainMs: r1(extra.loop.mainMs), skipped: extra.loop.skipped };
      if (extra.loop.workerMs !== undefined) loop.workerMs = r1(extra.loop.workerMs);
      if (extra.loop.refind) loop.refind = { ...extra.loop.refind, ms: r1(extra.loop.refind.ms) };
      frame.loop = loop;
    }
    this.frames.push(frame);
  }

  /** Logs a player action (decision log only), after the frames added so far. */
  addAction(action: PlayAction, nowMs: number): void {
    this.log?.actions.push({ t: nowMs - this.startMs, afterFrame: this.frames.length - 1, action });
  }

  /** Logs what the player meant for a string ("Wrong instrument?"). */
  addWrongInstrument(label: Omit<WrongInstrumentLabel, 't'>, nowMs: number): void {
    this.log?.wrongInstrument.push({ t: nowMs - this.startMs, ...label });
  }

  stop(): { recording: LandmarkRecording; fileName: string } | null {
    if (!this.startDate || !this.source) return null;
    const recording: LandmarkRecording = {
      format: RECORDING_FORMAT,
      version: RECORDING_VERSION,
      recordedAt: localIsoString(this.startDate),
      source: this.source,
      frames: this.frames,
    };
    if (this.log) recording.decisionLog = this.log;
    this.log = null;
    const fileName = recordingFileName(this.startDate);
    this.startDate = null;
    this.source = null;
    this.frames = [];
    this.labelAt = null;
    return { recording, fileName };
  }
}

/** Saves a recording to the user's downloads. */
export function downloadRecording(recording: LandmarkRecording, fileName: string): void {
  const blob = new Blob([JSON.stringify(recording)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
