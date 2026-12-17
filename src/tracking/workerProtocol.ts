/** Messages between the main thread and the hand detection worker. */
import type { HandFrame } from './types';

export type Delegate = 'GPU' | 'CPU';

export type ToWorker =
  | { type: 'init' }
  | { type: 'frame'; id: number; image: ImageBitmap | VideoFrame; timestampMs: number }
  | { type: 'close' };

export type FromWorker =
  | { type: 'ready'; delegate: Delegate }
  | { type: 'result'; id: number; hands: HandFrame[]; detectionMs: number }
  | { type: 'error'; id?: number; message: string };
