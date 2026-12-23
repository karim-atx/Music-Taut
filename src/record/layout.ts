/**
 * The video's size, and where the camera image sits in it. Pure (tests/unit/recordVideo.test.ts).
 *
 * The whole camera image always shows. Filling a 9:16 video with an upright phone's 3:4 image would cut a quarter
 * of its width, which is where the hands and string ends are; so the image fits and any room left over is Memphis
 * bands, like the app's own upright view. A sideways 16:9 image fills its video exactly.
 */
import type { ViewTransform } from '../tracking/coords';
import type { SourceInfo } from '../tracking/types';

type Source = Pick<SourceInfo, 'width' | 'height' | 'mirrored'>;

export interface VideoSize {
  width: number;
  height: number;
}

/**
 * Upright (1080×1920) when the camera image is upright, else sideways (1920×1080); the smaller 720p pair on weak
 * devices. Fixed for the whole recording, also if the phone turns. Without a camera image the screen decides.
 */
export function videoSize(source: Pick<Source, 'width' | 'height'> | null, screen: VideoSize, small: boolean): VideoSize {
  const by = source ?? screen;
  const upright = by.width === by.height ? screen.height > screen.width : by.height > by.width;
  const [long, short] = small ? [1280, 720] : [1920, 1080];
  return upright ? { width: short, height: long } : { width: long, height: short };
}

/** The whole camera image, centred, as large as fits. */
export function videoView(source: Source, size: VideoSize): ViewTransform {
  const scale = Math.min(size.width / source.width, size.height / source.height);
  const drawWidth = source.width * scale;
  const drawHeight = source.height * scale;
  return { drawWidth, drawHeight, offsetX: (size.width - drawWidth) / 2, offsetY: (size.height - drawHeight) / 2, mirrored: source.mirrored };
}

/** Video pixels per CSS pixel of the app's drawing: strings and labels look as big as on a 450 px wide phone. */
export function drawScale(size: VideoSize): number {
  return Math.min(size.width, size.height) / 450;
}

/** Longest gap between two drawn frames when drawing is slow (a video under 10 fps is no use). */
const MAX_GAP_MS = 100;
/**
 * Time until the next video frame: 30 fps, or less often when one frame takes long to draw, so drawing the video
 * never takes more than a third of the main thread and hand tracking keeps its pace.
 */
export function frameGapMs(costMs: number): number {
  return Math.min(MAX_GAP_MS, Math.max(1000 / 30, costMs * 3));
}
