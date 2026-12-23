/** Messages between the main thread and the hand detection and pose workers. */
import type { HandFrame, PoseFrame } from './types';

export type { PoseFrame } from './types';

export type Delegate = 'GPU' | 'CPU';

export type ToWorker =
  /** `cpuOnly` (dev, ?delegate=cpu): run on the CPU, for comparing delegates. */
  | { type: 'init'; maxHands: number; cpuOnly: boolean }
  | { type: 'frame'; id: number; image: ImageBitmap | VideoFrame; timestampMs: number }
  /** Most hands the tracker looks for (2 for one person, more once a second body is seen). */
  | { type: 'max-hands'; maxHands: number }
  | { type: 'close' };

export type FromWorker =
  | { type: 'ready'; delegate: Delegate; loadMs: number; warmupMs: number }
  | { type: 'result'; id: number; hands: HandFrame[]; detectionMs: number }
  | { type: 'error'; id?: number; message: string };

/** Messages to and from the pose worker (pose.worker.ts). */
export type ToPoseWorker = { type: 'pose'; id: number; image: ImageBitmap | VideoFrame; timestampMs: number } | { type: 'close' };
/** `loadFailed`: the model itself could not load, so no frame will ever work (the error is then about loading). */
export type FromPoseWorker = { type: 'pose-result'; id: number; poses: PoseFrame[] | null; poseMs: number; error?: string; loadFailed?: boolean };
