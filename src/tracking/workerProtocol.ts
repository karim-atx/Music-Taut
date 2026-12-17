/** Messages between the main thread and the hand detection worker. */
import type { HandFrame } from './types';

export type Delegate = 'GPU' | 'CPU';

/** One person's body from the Pose Landmarker, in normalised image coordinates. */
export interface PoseFrame {
  /** Left and right wrist (pose landmarks 15 and 16), null if not visible. */
  wrists: ({ x: number; y: number } | null)[];
  /** Between the shoulders. */
  centre: { x: number; y: number };
  /** Bounding box of the visible body points. */
  box: { x0: number; y0: number; x1: number; y1: number };
}

export type ToWorker =
  | { type: 'init'; maxHands: number }
  | { type: 'frame'; id: number; image: ImageBitmap | VideoFrame; timestampMs: number; pose: boolean }
  | { type: 'close' };

export type FromWorker =
  | { type: 'ready'; delegate: Delegate; loadMs: number; warmupMs: number }
  | { type: 'result'; id: number; hands: HandFrame[]; detectionMs: number; poses?: PoseFrame[]; poseMs?: number; poseError?: string }
  | { type: 'error'; id?: number; message: string };
