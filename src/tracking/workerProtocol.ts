/** Messages between the main thread and the hand detection worker. */
import type { HandFrame, PoseFrame } from './types';
import type { ZoomRect } from './zoom';

export type { PoseFrame } from './types';

export type Delegate = 'GPU' | 'CPU';

export type ToWorker =
  | {
      type: 'init';
      maxHands: number;
      /** Dev (?zoom=1): keep a centre crop on, to test the far-hands path. */
      forceZoom?: boolean;
      /** Dev (?delegate=cpu): run on the CPU, for comparing delegates. */
      cpuOnly?: boolean;
      /** MediaPipe thresholds (TRACKING.confidence; the worker has its own copy of the config, so they are sent). */
      confidence?: { minHandDetectionConfidence: number; minHandPresenceConfidence: number; minTrackingConfidence: number };
      /** Which crop searches run (TRACKING.features: refindCrops, poseSeeds, zoomCrop). Absent: all. */
      crops?: { refind: boolean; seeds: boolean; zoom: boolean };
    }
  | { type: 'frame'; id: number; image: ImageBitmap | VideoFrame; timestampMs: number }
  /** The latest pose result (from the pose worker), for the far-hands zoom. */
  | { type: 'poses'; poses: PoseFrame[] }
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
      /** Re-find crops searched on this frame (refind.ts), and how many found a hand. */
      refind?: { crops: number; found: number; ms: number };
      /** Worker time from receiving the frame to posting the result, ms (includes copying crops). */
      workerMs?: number;
    }
  | { type: 'error'; id?: number; message: string };

/** Messages to and from the pose worker (pose.worker.ts). */
export type ToPoseWorker = { type: 'pose'; id: number; image: ImageBitmap | VideoFrame; timestampMs: number } | { type: 'close' };
/** `loadFailed`: the model itself could not load, so no frame will ever work (the error is then about loading). */
export type FromPoseWorker = { type: 'pose-result'; id: number; poses: PoseFrame[] | null; poseMs: number; error?: string; loadFailed?: boolean };
