/**
 * Recording a video (docs/PLAN.md, Recording): the Record button, 3-2-1, the recording itself, its outro and the
 * preview card.
 * main.ts makes one VideoRecording and calls frame() on every screen frame.
 */
import '../styles/record.css';
import { drawScene, type Scene } from './compositor';
import { RecordFlow, clock, type Phase, type Step } from './flow';
import { pickFormat, type VideoFormat } from './format';
import { frameGapMs, videoSize, type VideoSize } from './layout';
import { OUTRO_FONT, OUTRO_MS, Outro } from './outro';
import outroMusic from './outro.mp3';
import { Take } from './take';
import { PlayedNotes, videoFileName } from './title';
import { patchWebmDuration } from './webm';

export type { Scene } from './compositor';

const HANDS_KEY = 'taut.videoHands';
/** Shorter than this is a mistaken press, not a video. */
const MIN_MS = 500;

export interface RecordingHost {
  /** True while the player can play (the button shows only then; a recording ends when it stops). */
  playing(): boolean;
  /** Turns the sound on (called from the tap) and gives the app's sound as a stream once it is ready. */
  sound(): Promise<MediaStream | null>;
  source(): Scene['source'] | null;
  screen(): VideoSize;
  /** A weak device: record at 720p. */
  weak(): boolean;
  /** Stops ringing strings, so they don't sound over the preview. */
  quiet(): void;
  /** Loads a sound; what comes back plays it from an offset (seconds) and returns its stop, or null if it can't yet. */
  music(url: string): Promise<(offset: number) => (() => void) | null>;
  message(text: string): void;
}

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function supportedFormat(): VideoFormat | null {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
  return pickFormat((t) => MediaRecorder.isTypeSupported(t), navigator.vendor.startsWith('Apple'));
}

const isAppleTouch = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.vendor.startsWith('Apple') && navigator.maxTouchPoints > 1);

export class VideoRecording {
  private readonly flow = new RecordFlow();
  private readonly format = supportedFormat();
  private readonly button = el<HTMLButtonElement>('video-button');
  private readonly buttonText = el('video-button-text');
  private readonly countdown = el('video-countdown');
  private readonly announce = el('video-status');
  private readonly ending = el('video-ending');
  private readonly card = el<HTMLDialogElement>('video-card');
  private readonly player = el<HTMLVideoElement>('video-player');
  private readonly heading = el('video-title');
  private readonly note = el('video-note');
  private readonly photosTip = el('video-photos-tip');
  private readonly saveLink = el<HTMLAnchorElement>('video-save');
  private readonly shareButton = el<HTMLButtonElement>('video-share');
  private readonly discardButton = el<HTMLButtonElement>('video-discard');
  private readonly handsToggle = el<HTMLInputElement>('video-hands');

  private take: Take | null = null;
  private sound: MediaStream | null = null;
  private file: File | null = null;
  private urls: string[] = [];
  private kept = false;
  private startedAt = 0;
  private lastFrameAt = -Infinity;
  /** Smoothed time to draw one video frame, ms. */
  private cost = 0;
  private frames = 0;
  private notes = new PlayedNotes();
  private shown = '';
  /** The outro being filmed. `at`: its time so far, ms; `since`: the last frame's time, null after a pause. */
  private outro: { picture: Outro; still: Promise<Blob | null>; at: number; since: number | null; playedMs: number } | null = null;
  private music: Awaited<ReturnType<RecordingHost['music']>> | null = null;
  private stopMusic: (() => void) | null = null;

  constructor(private readonly host: RecordingHost) {
    this.handsToggle.checked = loadHands();
    this.handsToggle.addEventListener('change', () => saveHands(this.handsToggle.checked));
    this.button.addEventListener('click', () => {
      const now = performance.now();
      this.act(this.flow.press(now), now);
      this.show(now);
    });
    // A hidden page draws nothing: the recording ends there, and its outro is filmed when the player is back.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return;
      this.interrupt('Recording stopped when you left the page.');
      this.holdOutro();
    });
    this.saveLink.addEventListener('click', () => this.markKept());
    this.shareButton.addEventListener('click', () => void this.share());
    this.discardButton.addEventListener('click', () => this.leaveCard());
    this.card.addEventListener('cancel', (e) => {
      e.preventDefault();
      this.leaveCard();
    });
    this.card.addEventListener('close', () => this.cleanUp());
  }

  /** The outro is being filmed or the preview card is open: play waits. */
  get previewing(): boolean {
    return this.flow.phase === 'outro' || this.flow.phase === 'finishing' || this.flow.phase === 'preview';
  }

  /** Counting down, recording or making the file: the button is needed. */
  get busy(): boolean {
    return this.flow.phase !== 'idle';
  }

  /** True when the next frames need the hands. */
  get wantsHands(): boolean {
    return this.handsToggle.checked;
  }

  /** A note sounded (of a song, if one is on): the video is named after what was played. */
  played(instrument: string, song: string | null): void {
    if (this.flow.phase === 'recording') this.notes.add(instrument, song);
  }

  /** For the browser tests. */
  get info(): { phase: Phase; format: VideoFormat | null; costMs: number; frames: number; size: VideoSize | null; bytes: number } {
    const c = this.take?.canvas;
    return { phase: this.flow.phase, format: this.format, costMs: this.cost, frames: this.frames, size: c ? { width: c.width, height: c.height } : null, bytes: this.file?.size ?? 0 };
  }

  /** Every screen frame; `scene` is only asked for when a video frame is due. */
  frame(now: number, scene: () => Scene): void {
    if (!this.format) return;
    if (!this.host.playing()) this.interrupt('Recording stopped because play stopped.');
    const step = this.flow.tick(now);
    if (step === 'start') this.begin(now, scene);
    else {
      if (step === 'stop') this.note.textContent = 'That was the full minute, the longest a video can be.';
      this.act(step, now);
    }
    if (this.flow.phase === 'recording' && now - this.lastFrameAt >= frameGapMs(this.cost) - 4) this.drawFrame(now, () => drawScene(this.take!.ctx, scene(), now));
    if (this.flow.phase === 'outro') this.outroFrame(now);
    this.show(now);
  }

  private act(step: Step, now: number): void {
    if (step === 'prepare') this.prepare();
    else if (step === 'cancel') this.dropTake();
    else if (step === 'stop') this.beginOutro(now);
  }

  private prepare(): void {
    this.note.textContent = '';
    this.sound = null;
    const source = this.host.source();
    this.take = new Take(videoSize(source, this.host.screen(), this.host.weak()), this.format!);
    const take = this.take;
    // Ready long before the recording ends. Without its music the outro is silent.
    void document.fonts?.load(`700 50px ${OUTRO_FONT}`).catch(() => {});
    if (!this.music) this.host.music(outroMusic).then((m) => (this.music = m), (err) => console.warn('No music for the outro.', err));
    this.host.sound().then(
      (s) => {
        if (this.take === take) this.sound = s;
      },
      () => {},
    );
  }

  private begin(now: number, scene: () => Scene): void {
    const take = this.take!;
    this.cost = 0;
    this.frames = 0;
    this.notes = new PlayedNotes();
    this.startedAt = now;
    try {
      this.drawFrame(now, () => drawScene(take.ctx, scene(), now));
      take.start(this.sound, () => {
        if (this.take !== take) return;
        this.interrupt('Recording stopped early. This is what was recorded.');
        this.endOutro(performance.now());
      });
    } catch (err) {
      console.warn('Recording could not start.', err);
      this.flow.finished(false, now);
      this.dropTake();
      this.host.message('Recording could not start in this browser');
      return;
    }
    if (!this.sound) this.note.textContent = 'The sound was not ready, so this video is silent.';
    this.announce.textContent = 'Recording';
  }

  private drawFrame(now: number, draw: () => void): void {
    const t0 = performance.now();
    draw();
    const cost = performance.now() - t0;
    this.cost = this.frames ? this.cost * 0.9 + cost * 0.1 : cost;
    this.frames++;
    this.lastFrameAt = now;
  }

  private interrupt(why: string): void {
    const now = performance.now();
    const step = this.flow.interrupt(now);
    if (!step) return;
    if (step === 'stop') this.note.textContent = why;
    this.act(step, now);
    this.show(now);
  }

  /** The recorder runs on: the outro goes into the same file, drawn for the same size. */
  private beginOutro(now: number): void {
    const take = this.take!;
    const playedMs = now - this.startedAt;
    const still = take.still();
    this.announce.textContent = 'Recording stopped';
    // Too short to keep, or the recorder gave up: there is nothing to add to.
    if (playedMs < MIN_MS || !take.alive) {
      this.flow.ended(now);
      void this.finish(playedMs, playedMs, still);
      return;
    }
    this.host.quiet();
    const last = document.createElement('canvas');
    last.width = take.canvas.width;
    last.height = take.canvas.height;
    last.getContext('2d')!.drawImage(take.canvas, 0, 0);
    this.outro = { picture: new Outro(take.ctx, last), still, at: 0, since: null, playedMs };
    this.announce.textContent = 'Recording stopped. Adding the Taut ending';
    this.ending.hidden = false;
    take.canvas.classList.add('ending');
  }

  private outroFrame(now: number): void {
    const o = this.outro;
    if (!o || document.visibilityState === 'hidden') return;
    this.take!.resume();
    if (o.since !== null) o.at += now - o.since;
    o.since = now;
    this.stopMusic ??= this.music?.(o.at / 1000) ?? null;
    if (now - this.lastFrameAt >= frameGapMs(this.cost) - 4 || o.at >= OUTRO_MS) this.drawFrame(now, () => o.picture.draw(o.at));
    if (o.at >= OUTRO_MS) this.endOutro(now);
  }

  /** The page is hidden: the outro waits. */
  private holdOutro(): void {
    if (!this.outro) return;
    this.take?.pause();
    this.outro.since = null;
    this.stopMusic?.();
    this.stopMusic = null;
  }

  private endOutro(now: number): void {
    const o = this.outro;
    if (!o || this.flow.phase !== 'outro') return;
    this.flow.ended(now);
    void this.finish(o.playedMs, o.playedMs + o.at, o.still);
  }

  /** `playedMs`: the recording alone; `ms`: with its outro. */
  private async finish(playedMs: number, ms: number, still: Promise<Blob | null>): Promise<void> {
    const take = this.take!;
    let blob: Blob | null = null;
    try {
      blob = await take.stop();
      if (blob && this.format!.extension === 'webm') blob = await patchWebmDuration(blob, ms);
    } catch (err) {
      console.warn('The video could not be finished.', err);
    }
    const poster = await still.catch(() => null);
    this.dropTake();
    const usable = blob !== null && playedMs >= MIN_MS;
    this.flow.finished(usable, performance.now());
    if (usable) this.openCard(blob!, poster);
    else this.host.message(playedMs < MIN_MS ? 'That was too short to keep' : 'The video could not be made. Please try again');
    this.show(performance.now());
  }

  private dropTake(): void {
    this.stopMusic?.();
    this.stopMusic = null;
    this.outro = null;
    this.ending.hidden = true;
    this.take?.dispose();
    this.take = null;
    this.sound = null;
  }

  // ---------- the preview card ----------

  private openCard(blob: Blob, poster: Blob | null): void {
    this.host.quiet();
    const format = this.format!;
    const title = this.notes.title();
    this.heading.textContent = title ?? 'Your video';
    this.file = new File([blob], videoFileName(title, new Date(), format.extension), { type: format.type });
    const url = URL.createObjectURL(this.file);
    this.urls = [url];
    if (poster) {
      const p = URL.createObjectURL(poster);
      this.urls.push(p);
      this.player.poster = p;
    }
    this.player.src = url;
    this.saveLink.href = url;
    this.saveLink.download = this.file.name;
    const canShare = this.canShare(this.file);
    this.shareButton.hidden = !canShare;
    this.photosTip.hidden = !(canShare && isAppleTouch());
    this.kept = false;
    this.discardButton.textContent = 'Discard';
    this.note.hidden = !this.note.textContent;
    this.card.showModal();
  }

  private canShare(file: File): boolean {
    try {
      return typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true;
    } catch {
      return false;
    }
  }

  /** The file is ready and nothing is awaited first: phones open the share sheet only straight from a tap. */
  private async share(): Promise<void> {
    if (!this.file) return;
    try {
      await navigator.share({ files: [this.file] });
      this.markKept();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return; // closed without sharing
      this.note.hidden = false;
      this.note.textContent = 'Sharing did not work here. Press Save instead.';
    }
  }

  private markKept(): void {
    this.kept = true;
    this.discardButton.textContent = 'Done';
  }

  /** Discard (asked once more, as the video cannot be brought back) or, once saved or shared, Done. */
  private leaveCard(): void {
    if (!this.kept) {
      this.kept = true;
      this.discardButton.textContent = 'Press again to discard';
      setTimeout(() => {
        if (this.discardButton.textContent !== 'Press again to discard') return;
        this.kept = false;
        this.discardButton.textContent = 'Discard';
      }, 4000);
      return;
    }
    this.card.close();
  }

  private cleanUp(): void {
    this.player.pause();
    this.player.removeAttribute('src');
    this.player.removeAttribute('poster');
    this.player.load();
    this.saveLink.removeAttribute('href');
    this.file = null;
    const urls = this.urls;
    this.urls = [];
    // A download that has just begun may still be reading.
    setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 30_000);
    const now = performance.now();
    this.flow.close(now);
    this.show(now);
  }

  // ---------- the button and the countdown ----------

  private show(now: number): void {
    const phase = this.flow.phase;
    const count = this.flow.count(now);
    const time = clock(this.flow.elapsed(now));
    const hidden = !this.format || (!this.host.playing() && phase !== 'finishing' && phase !== 'outro');
    const key = `${phase} ${count} ${time} ${hidden}`;
    if (key === this.shown) return;
    this.shown = key;
    this.button.hidden = hidden;
    this.button.dataset.phase = phase;
    this.button.disabled = phase === 'outro' || phase === 'finishing' || phase === 'preview';
    this.button.setAttribute('aria-label', phase === 'countdown' ? 'Cancel recording' : phase === 'recording' ? 'Stop recording' : 'Record');
    this.buttonText.textContent = phase === 'countdown' ? 'Cancel' : phase === 'recording' ? time : phase === 'outro' || phase === 'finishing' ? 'Wait…' : 'Record';
    this.countdown.hidden = count === null;
    if (count !== null) this.countdown.textContent = String(count);
    document.body.classList.toggle('video-counting', count !== null);
  }
}

/** One moment of the outro as a picture, for the browser tests. */
export async function outroPicture(width: number, height: number, ms: number): Promise<string> {
  await document.fonts.load(`700 50px ${OUTRO_FONT}`);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  new Outro(c.getContext('2d', { alpha: false })!).draw(ms);
  return c.toDataURL('image/png');
}

/** Time to draw a frame of the outro around that moment, ms, for the browser tests. */
export function outroCost(width: number, height: number, ms: number): number {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d', { alpha: false })!;
  const o = new Outro(ctx);
  o.draw(ms);
  ctx.getImageData(0, 0, 1, 1);
  const t0 = performance.now();
  for (let i = 0; i < 10; i++) {
    o.draw(ms + i * 10);
    // Reading a pixel makes the browser finish drawing.
    ctx.getImageData(0, 0, 1, 1);
  }
  return (performance.now() - t0) / 10;
}

function loadHands(): boolean {
  try {
    return window.localStorage.getItem(HANDS_KEY) === '1';
  } catch {
    return false;
  }
}

function saveHands(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(HANDS_KEY, '1');
    else window.localStorage.removeItem(HANDS_KEY);
  } catch {
    // Not stored: it still applies until the page is closed.
  }
}

