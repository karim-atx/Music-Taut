/**
 * One recording: the hidden video canvas, its stream with the app's sound, and the MediaRecorder.
 *
 * Safari, from WebKit's bug list (not tried on a phone here):
 * - A canvas stream gives a frame only when the canvas is drawn on, and old versions gave black video, so the canvas
 *   stays in the page (one invisible pixel), is opaque, and is drawn right before the start and on every frame
 *   (WebKit bugs 181663, 229611).
 * - Data is asked for once a second: Safari 26 sends empty pieces for shorter times (bug 301507), and never through
 *   requestData(), which could break MP4 files in iOS 18.4 betas (bug 290002).
 * - Every track is there before the start.
 * - Some iPads never sent "stop": after 4 s the pieces received so far are used.
 */
import { AUDIO_BITRATE, videoBitrate, type VideoFormat } from './format';
import type { VideoSize } from './layout';

const PIECE_MS = 1000;
const STOP_WAIT_MS = 4000;

export class Take {
  readonly canvas = document.createElement('canvas');
  readonly ctx: CanvasRenderingContext2D;
  private readonly pieces: Blob[] = [];
  private readonly stream: MediaStream;
  private recorder: MediaRecorder | null = null;
  private stopped: Promise<void> | null = null;

  constructor(size: VideoSize, private readonly format: VideoFormat) {
    this.canvas.width = size.width;
    this.canvas.height = size.height;
    this.canvas.className = 'video-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.ctx = this.canvas.getContext('2d', { alpha: false })!;
    document.body.append(this.canvas);
    // No frame rate here: the app draws at most 30 a second itself.
    this.stream = this.canvas.captureStream();
  }

  /** Starts recording; draw the canvas once first. `onBroken`: the recorder stopped by itself. */
  start(sound: MediaStream | null, onBroken: () => void): void {
    const tracks = [...this.stream.getVideoTracks(), ...(sound?.getAudioTracks() ?? [])];
    const recorder = new MediaRecorder(new MediaStream(tracks), {
      mimeType: this.format.mimeType,
      videoBitsPerSecond: videoBitrate(this.canvas.width, this.canvas.height),
      audioBitsPerSecond: AUDIO_BITRATE,
    });
    recorder.addEventListener('dataavailable', (e) => {
      if (e.data.size > 0) this.pieces.push(e.data);
    });
    this.stopped = new Promise((done) => recorder.addEventListener('stop', () => done(), { once: true }));
    recorder.addEventListener('error', onBroken, { once: true });
    void this.stopped.then(onBroken);
    recorder.start(PIECE_MS);
    this.recorder = recorder;
  }

  /** Still taking pictures and sound (or waiting to). */
  get alive(): boolean {
    return this.recorder !== null && this.recorder.state !== 'inactive';
  }

  /** Nothing is recorded until resume(): a hidden page draws nothing. */
  pause(): void {
    if (this.recorder?.state === 'recording') this.recorder.pause();
  }

  resume(): void {
    if (this.recorder?.state === 'paused') this.recorder.resume();
  }

  /** Ends the recording and returns the file, or null when there is nothing in it. */
  async stop(): Promise<Blob | null> {
    const r = this.recorder;
    if (r && r.state !== 'inactive') r.stop();
    await Promise.race([this.stopped, new Promise((done) => setTimeout(done, STOP_WAIT_MS))]);
    return this.pieces.length ? new Blob(this.pieces, { type: this.format.type }) : null;
  }

  /** A still for the preview (iPhones show a black box until a video plays). */
  still(): Promise<Blob | null> {
    return new Promise((done) => this.canvas.toBlob(done, 'image/jpeg', 0.8));
  }

  /** Lets go of the canvas and its memory. The sound's track is the app's own and stays. */
  dispose(): void {
    for (const t of this.stream.getVideoTracks()) t.stop();
    this.canvas.remove();
    this.canvas.width = this.canvas.height = 0;
    this.pieces.length = 0;
  }
}
