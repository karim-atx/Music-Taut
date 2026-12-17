/** Messages between the main thread and the hand detection worker. */
import type { HandFrame, PoseFrame } from './types';
import type { ZoomRect } from './zoom';

export type { PoseFrame } from './types';

export type Delegate = 'GPU' | 'CPU';

export type ToWorker =
  | { type: 'init'; maxHands: number; /** Dev (?zoom=1): keep a centre crop on, to test the far-hands path. */ forceZoom?: boolean; /** Dev (?delegate=cpu): run on the CPU, for comparing delegates. */ cpuOnly?: boolean }
  | { type: 'frame'; id: number; image: ImageBitmap | VideoFrame; timestampMs: number; pose: boolean }
  /** Most hands the full-frame tracker looks for (2 for one person, more once a second body is seen). */
  | { type: 'max-hands'; maxHands: number }
  | { type: 'close' };

export type FromWorker =
  | { type: 'ready'; delegate: Delegate; loadMs: number; warmupMs: number }
  | {
      type: 'result';
      id: number;
      hands: HandFrame[];
      detectionMs: number;
      poses?: PoseFrame[];
      poseMs?: number;
      poseError?: string;
      /** The zoomed-in crop used on this frame (far-away person), if any. */
      zoom?: ZoomRect | null;
      /** Whether the full-frame tracker ran on this frame (it is skipped on some frames while zoomed in). */
      fullFrame?: boolean;
    }
  | { type: 'error'; id?: number; message: string };
