/**
 * Which video format to record in, how many bits to spend, and what to call the file. Pure (tested in
 * tests/unit/recordVideo.test.ts).
 */
export interface VideoFormat {
  /** For MediaRecorder (with codecs). */
  mimeType: string;
  /** For the saved file (without codecs: phones share and save by this). */
  type: 'video/mp4' | 'video/webm';
  extension: 'mp4' | 'webm';
}

/** H.264 up to level 4.2 (1080p at 30 fps needs 4.0) with AAC: plays everywhere, and phones take it into Photos. */
const MP4_H264 = [
  'video/mp4;codecs=avc1.64002A,mp4a.40.2',
  'video/mp4;codecs=avc1.4D402A,mp4a.40.2',
  'video/mp4;codecs=avc1.42E02A,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
];
const WEBM = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

/**
 * MP4 with H.264 and AAC first, then WebM. A browser that only says yes to plain "video/mp4" is trusted before WebM
 * if it is Safari (it always means H.264 there); elsewhere plain MP4 can hold VP9, which fewer players open than
 * WebM, so it comes last. Null: this browser cannot record.
 */
export function pickFormat(isTypeSupported: (type: string) => boolean, apple: boolean): VideoFormat | null {
  const order = apple ? [...MP4_H264, 'video/mp4', ...WEBM] : [...MP4_H264, ...WEBM, 'video/mp4'];
  const mimeType = order.find((t) => isTypeSupported(t));
  if (!mimeType) return null;
  return mimeType.startsWith('video/mp4') ? { mimeType, type: 'video/mp4', extension: 'mp4' } : { mimeType, type: 'video/webm', extension: 'webm' };
}

/** Bits per second: 8 Mbit/s at 1080p (a full minute is about 60 MB), 4.5 at 720p. */
export function videoBitrate(width: number, height: number): number {
  return width * height > 1280 * 720 ? 8_000_000 : 4_500_000;
}
export const AUDIO_BITRATE = 160_000;

/** For example "Taut-2026-12-23-0148.mp4", in the player's own time. */
export function videoFileName(when: Date, extension: string): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `Taut-${when.getFullYear()}-${two(when.getMonth() + 1)}-${two(when.getDate())}-${two(when.getHours())}${two(when.getMinutes())}.${extension}`;
}
