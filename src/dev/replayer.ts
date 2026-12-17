/**
 * Replays a landmark recording in real time, using its own timestamps, camera
 * resolution and mirroring so the replay lines up with the live view.
 */
import type { LandmarkFrame } from '../tracking/types';
import { frameIndexAt, parseRecording, type LandmarkRecording } from './recordingFormat';

export class Replayer {
  private startMs = 0;
  constructor(
    readonly recording: LandmarkRecording,
    readonly loop = true,
  ) {}

  /** Duration in ms (time of the last frame). */
  get duration(): number {
    return this.recording.frames.at(-1)?.t ?? 0;
  }

  start(nowMs: number): void {
    this.startMs = nowMs;
  }

  /** The frame to show at `nowMs`, or null if the replay has ended (loop off). */
  frameAt(nowMs: number): { frame: LandmarkFrame | null; index: number } | null {
    const frames = this.recording.frames;
    let elapsed = nowMs - this.startMs;
    if (elapsed > this.duration) {
      if (!this.loop) return null;
      // Hold the last frame for one frame-gap before looping.
      const period = this.duration + (frames.length > 1 ? this.duration / (frames.length - 1) : 33);
      elapsed %= period;
    }
    const index = frameIndexAt(frames, elapsed);
    return { frame: frames[index] ?? null, index };
  }
}

export async function loadRecordingFile(file: File): Promise<LandmarkRecording> {
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch {
    throw new Error(`${file.name} is not valid JSON.`);
  }
  return parseRecording(json);
}
