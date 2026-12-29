/**
 * Audio engine: one AudioContext and the string-synthesis worklet.
 *
 * Browsers only allow sound after a tap, so the context is created inside the
 * Start button's click handler. On iPhone, the audio session is set to
 * "playback" first, so Taut plays even with the silent switch on
 * (PLAN.md, Phones and tablets).
 */
import workletUrl from './string.worklet.ts?worker&url';
import type { BowMessage, FromWorklet, LoopInfo, NoteMessage, ToWorklet, WorkletOptions } from './protocol';
import type { SpaceId } from './spaces';

/** Safari 16.4+: play with the silent switch on. Must run before the AudioContext starts. */
function setPlaybackAudioSession(): boolean {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  if (!nav.audioSession) return false;
  try {
    nav.audioSession.type = 'playback';
    return true;
  } catch {
    return false;
  }
}

/** The volume setting: 0 (silent) to 1 (as made), where it starts. */
export const DEFAULT_VOLUME = 1;

export async function createStringNode(ctx: BaseAudioContext, options: WorkletOptions = {}): Promise<AudioWorkletNode> {
  await ctx.audioWorklet.addModule(workletUrl);
  return new AudioWorkletNode(ctx, 'taut-strings', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: options,
  });
}

export class AudioEngine {
  readonly ctx: AudioContext;
  private node: AudioWorkletNode | null = null;
  /** The player's volume: only what is heard, never what a video records. */
  private readonly volume: GainNode;
  readonly ready: Promise<void>;
  readonly silentSwitchFix: boolean;

  /** Call from a tap or click handler. */
  constructor() {
    this.silentSwitchFix = setPlaybackAudioSession();
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.volume = new GainNode(this.ctx);
    this.volume.connect(this.ctx.destination);
    this.resume();
    this.ready = createStringNode(this.ctx).then((node) => {
      node.connect(this.volume);
      node.port.onmessage = (e: MessageEvent<FromWorklet>) => {
        if (e.data.type === 'droning') this.droningNow = new Set(e.data.ids);
        else if (e.data.type === 'loop') {
          this.loopNow = e.data;
          this.loopSeen = this.ctx.currentTime;
          this.onLoop();
        } else this.onLooped(e.data);
      };
      this.node = node;
      if (this.light) this.setLight(true);
      this.setSpace(this.space);
    });
    // Nobody is playing a hidden page: nothing may go on sounding there, least of all a drone.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.stop(80);
    });
    window.addEventListener('pagehide', () => this.stop(80));
  }

  private droningNow: ReadonlySet<number> = new Set();

  /** The strings (ids) whose drone is sounding now. */
  get droning(): ReadonlySet<number> {
    return this.droningNow;
  }

  /**
   * Call from later taps too: phones suspend the context when the tab is hidden (iPhone also: 'interrupted', by a
   * call or Siri). Refused outside a tap, or during the call: no error, the next tap tries again.
   */
  resume(): void {
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  private tapNode: MediaStreamAudioDestinationNode | null = null;

  /** Everything played, at full volume, as a stream for recording. Null until the sound is ready. */
  recordingStream(): MediaStream | null {
    if (!this.node) return null;
    if (!this.tapNode) {
      this.tapNode = this.ctx.createMediaStreamDestination();
      this.node.connect(this.tapNode);
    }
    return this.tapNode.stream;
  }

  /** A sound file, ready to play. */
  async load(url: string): Promise<AudioBuffer> {
    return this.ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
  }

  /**
   * Plays a sound from `offset` seconds, heard at the player's volume and recorded at full. Returns what stops it, or
   * null while the sound is paused (try again: it would start late otherwise).
   */
  playSound(buffer: AudioBuffer, offset: number): (() => void) | null {
    if (this.ctx.state !== 'running') return null;
    const source = new AudioBufferSourceNode(this.ctx, { buffer });
    source.connect(this.volume);
    if (this.tapNode) source.connect(this.tapNode);
    source.start(0, offset);
    return () => {
      source.stop();
      source.disconnect();
    };
  }

  /** Plays a flick in the string's style. A flick on a droning string stops the drone (player.ts). */
  play(note: Omit<NoteMessage, 'type'>): void {
    // While the sound is paused (a call), notes would pile up and all play at once afterwards.
    if (this.ctx.state !== 'running') return;
    this.send({ type: 'pluck', ...note });
  }

  /** A bow on a string: call it every frame while it moves (`speed` 0..1). The first call starts the note. */
  bow(bow: Omit<BowMessage, 'type'>): void {
    if (this.ctx.state !== 'running') return;
    this.send({ type: 'bow', ...bow });
  }

  /** The bow leaves the string. */
  bowEnd(stringId: number): void {
    this.send({ type: 'bowEnd', stringId });
  }

  /** 0 (silent) to 1 (as made). Squared: the ear hears loudness that way, so half way sounds about half as loud. */
  setVolume(v: number): void {
    this.volume.gain.setTargetAtTime(v * v, this.ctx.currentTime, 0.02);
  }

  private loopNow: LoopInfo = { state: 'off', layers: 0, seconds: 0, at: 0 };
  private loopSeen = 0;
  /** The loop changed (its state or its layers). */
  onLoop: () => void = () => {};
  /** The loop plays a string. */
  onLooped: (m: Extract<FromWorklet, { type: 'looped' }>) => void = () => {};

  get loop(): LoopInfo {
    return this.loopNow;
  }

  /** How far through its round the loop is, 0..1. */
  get loopProgress(): number {
    const { seconds, at, state } = this.loopNow;
    return seconds > 0 && state !== 'paused' ? ((at + this.ctx.currentTime - this.loopSeen) % seconds) / seconds : 0;
  }

  /** The loop button, taking back its newest layer, or ending it. */
  loopDo(what: 'press' | 'undo' | 'clear'): void {
    // Pressed before the sound is ready: as soon as it is.
    void this.ready.then(() => this.send({ type: 'loop', do: what }));
  }

  private space: SpaceId = 'room';

  setSpace(space: SpaceId): void {
    this.space = space;
    this.send({ type: 'space', space });
  }

  private light = false;

  /** Cheaper sound for slow devices (the low tier). */
  setLight(on: boolean): void {
    this.light = on;
    this.send({ type: 'light', on });
  }

  /** Clear all: the strings go quiet, a loop plays on. */
  stopStrings(fadeMs = 150): void {
    this.send({ type: 'stop', fadeMs, keepLoop: true });
  }

  /** Fades every sound (or one string's) out over `fadeMs`, with its notes to come and its drone: no click. A loop pauses. */
  stop(fadeMs = 120, stringId?: number): void {
    const m: ToWorklet = stringId === undefined ? { type: 'stop', fadeMs } : { type: 'stop', fadeMs, stringId };
    this.send(m);
  }

  private send(m: ToWorklet): void {
    this.node?.port.postMessage(m);
  }
}
