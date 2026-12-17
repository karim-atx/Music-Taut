/**
 * Landmark recorder: collects frames while you perform and saves them as a
 * JSON file (see recordingFormat.ts). The file goes straight to your downloads.
 */
import type { HandFrame, LandmarkFrame, SourceInfo } from '../tracking/types';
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

  start(source: SourceInfo, nowMs: number, date = new Date()): void {
    this.frames = [];
    this.startMs = nowMs;
    this.startDate = date;
    this.source = { ...source };
  }

  /** Adds one camera frame. Frames with no hands are kept too, so timing is exact. */
  add(hands: readonly HandFrame[], nowMs: number, detectionMs?: number): void {
    if (!this.isRecording) return;
    const frame: LandmarkFrame = { t: Math.round((nowMs - this.startMs) * 10) / 10, hands: [...hands] };
    if (detectionMs !== undefined) frame.detectionMs = Math.round(detectionMs * 10) / 10;
    this.frames.push(frame);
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
    const fileName = recordingFileName(this.startDate);
    this.startDate = null;
    this.source = null;
    this.frames = [];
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
