/** Recording a video: the format, the size and place of the picture, the steps and their times, the name, the WebM length. */
import { describe, expect, it } from 'vitest';
import { COUNTDOWN_MS, MAX_MS, RecordFlow, clock } from '../../src/record/flow';
import { pickFormat, videoBitrate } from '../../src/record/format';
import { frameGapMs, videoSize, videoView } from '../../src/record/layout';
import { PlayedNotes, videoFileName } from '../../src/record/title';
import { SONGS } from '../../src/model/songs';
import { patchWebmDuration, withDuration } from '../../src/record/webm';
import { fromSpace, screenSegment, toSpace } from '../../src/tracking/space';

const supports = (...ok: string[]) => (t: string) => ok.some((o) => t.startsWith(o));

describe('format', () => {
  it('prefers MP4 with H.264 and AAC', () => {
    expect(pickFormat(() => true, false)).toEqual({ mimeType: 'video/mp4;codecs=avc1.64002A,mp4a.40.2', type: 'video/mp4', extension: 'mp4' });
  });
  it('Firefox: WebM', () => {
    expect(pickFormat(supports('video/webm;codecs=vp8', 'video/webm'), false)?.extension).toBe('webm');
  });
  it('Safari that only knows plain MP4 (or MP4 and WebM) records MP4', () => {
    const exact = (...ok: string[]) => (t: string) => ok.includes(t);
    expect(pickFormat(exact('video/mp4'), true)?.mimeType).toBe('video/mp4');
    expect(pickFormat(exact('video/mp4', 'video/webm'), true)?.extension).toBe('mp4');
  });
  it('MP4 without H.264 (some Chromium builds) comes after WebM', () => {
    expect(pickFormat((t) => !t.includes('avc1'), false)?.extension).toBe('webm');
  });
  it('nothing supported: no recording', () => {
    expect(pickFormat(() => false, true)).toBeNull();
  });
  it('bitrate: a minute stays under 70 MB', () => {
    expect((videoBitrate(1920, 1080) * 60) / 8).toBeLessThan(70e6);
    expect(videoBitrate(720, 1280)).toBeLessThan(videoBitrate(1080, 1920));
  });
});

describe('title', () => {
  const played = (...notes: [string, (string | null)?][]) => {
    const p = new PlayedNotes();
    for (const [instrument, song] of notes) p.add(instrument, song ?? null);
    return p.title();
  };
  const times = (n: number, instrument: string, song?: string) => Array.from({ length: n }, () => [instrument, song] as [string, string?]);
  it('the song and its instrument, whatever else was played', () => {
    expect(played(...times(9, 'Harp'), ...times(6, 'Guitar', 'Jingle Bells'))).toBe('Jingle Bells on guitar');
    expect(played(...times(5, 'Oud', 'Lamma Bada'), ...times(9, 'Oud', 'Al Rozana'))).toBe('Al Rozana on oud');
  });
  it('without a song (or only a try at one), the instruments, the most played first', () => {
    expect(played(['Guitar'], ['Guitar'])).toBe('Guitar solo');
    expect(played(['Guitar', 'Ode to Joy'])).toBe('Guitar solo');
    expect(played(['Guitar'], ['Harp'], ['Harp'])).toBe('Harp and guitar duet');
    expect(played(['Guitar'], ['Harp'], ['Oud'])).toBe('Guitar, harp and oud trio');
    expect(played(['Guitar'], ['Harp'], ['Oud'], ['Bass'])).toBe('Full band jam');
    expect(played()).toBeNull();
  });
  it('the file: the title, Taut and the day, in characters every device takes', () => {
    const day = new Date(2026, 11, 29, 16, 12);
    expect(videoFileName('Jingle Bells on guitar', day, 'mp4')).toBe('Jingle Bells on guitar - Taut, 29 Dec 2026.mp4');
    expect(videoFileName(null, day, 'webm')).toBe('My video - Taut, 29 Dec 2026.webm');
    expect(videoFileName('a/b: "c"?', day, 'mp4')).toBe('ab c - Taut, 29 Dec 2026.mp4');
    for (const s of SONGS) expect(videoFileName(s.name, day, 'mp4')).toBe(`${s.name} - Taut, 29 Dec 2026.mp4`);
  });
});

describe('layout', () => {
  const screen = { width: 390, height: 844 };
  it('upright or sideways by the camera image; smaller on weak devices', () => {
    expect(videoSize({ width: 960, height: 1280 }, screen, false)).toEqual({ width: 1080, height: 1920 });
    expect(videoSize({ width: 1280, height: 720 }, screen, false)).toEqual({ width: 1920, height: 1080 });
    expect(videoSize({ width: 960, height: 1280 }, screen, true)).toEqual({ width: 720, height: 1280 });
    expect(videoSize(null, screen, false)).toEqual({ width: 1080, height: 1920 });
  });
  it('sideways 16:9 fills the video', () => {
    expect(videoView({ width: 1280, height: 720, mirrored: true }, { width: 1920, height: 1080 })).toEqual({ drawWidth: 1920, drawHeight: 1080, offsetX: 0, offsetY: 0, mirrored: true });
  });
  it('no part of the camera image is ever cut, also after the phone turns while recording', () => {
    for (const size of [{ width: 1080, height: 1920 }, { width: 1920, height: 1080 }, { width: 720, height: 1280 }])
      for (const [width, height] of [[960, 1280], [1280, 960], [1280, 720], [720, 1280], [640, 480]] as const) {
        const v = videoView({ width, height, mirrored: true }, size);
        expect(v.offsetX).toBeGreaterThanOrEqual(0);
        expect(v.offsetY).toBeGreaterThanOrEqual(0);
        expect(v.drawWidth / v.drawHeight).toBeCloseTo(width / height, 6);
      }
  });
  it('string ends near the sides of an upright image stay in the video, on the same spot of the image', () => {
    const source = { width: 960, height: 1280, mirrored: true };
    const size = { width: 1080, height: 1920 };
    const view = videoView(source, size);
    const ends = { a: toSpace({ x: 0.05, y: 0.4 }, source), b: toSpace({ x: 0.95, y: 0.6 }, source) };
    const [a, b] = screenSegment(ends, source, view, { ...size, margin: 14 })!;
    expect(a.x).toBeCloseTo(0.95 * 1080, 3); // mirrored
    expect(b.x).toBeCloseTo(0.05 * 1080, 3);
    expect(a.y).toBeCloseTo(view.offsetY + 0.4 * view.drawHeight, 3);
    expect(fromSpace(ends.a, source).x).toBeCloseTo(0.05, 6);
  });
  it('30 frames a second, fewer when drawing is slow, never under 10', () => {
    expect(frameGapMs(2)).toBeCloseTo(33.3, 1);
    expect(frameGapMs(20)).toBe(60);
    expect(frameGapMs(500)).toBe(100);
  });
});

describe('steps', () => {
  it('countdown 3-2-1, recording, stop, preview, close', () => {
    const f = new RecordFlow();
    expect(f.press(1000)).toBe('prepare');
    expect([f.count(990), f.count(1000), f.count(2001), f.count(3999)]).toEqual([3, 3, 2, 1]);
    expect(f.tick(1000 + COUNTDOWN_MS - 1)).toBeNull();
    expect(f.tick(4000)).toBe('start');
    expect(f.elapsed(11_500)).toBe(7500);
    expect(clock(f.elapsed(11_500))).toBe('0:07');
    expect(f.press(12_000)).toBe('stop');
    // The outro is filmed, then the file is written: pressing or leaving changes nothing.
    expect(f.phase).toBe('outro');
    expect(f.press(12_001)).toBeNull();
    expect(f.interrupt(12_002)).toBeNull();
    f.ended(19_000);
    expect(f.phase).toBe('finishing');
    expect(f.press(19_001)).toBeNull();
    f.finished(true, 12_100);
    expect(f.phase).toBe('preview');
    expect(f.interrupt(12_200)).toBeNull(); // the video stays
    f.close(13_000);
    expect(f.phase).toBe('idle');
  });
  it('stops by itself after a minute', () => {
    const f = new RecordFlow();
    f.press(0);
    f.tick(COUNTDOWN_MS);
    expect(f.tick(COUNTDOWN_MS + MAX_MS - 1)).toBeNull();
    expect(f.tick(COUNTDOWN_MS + MAX_MS)).toBe('stop');
    expect(clock(MAX_MS)).toBe('1:00');
  });
  it('an interruption drops a countdown and keeps a recording; pressing during the countdown cancels', () => {
    const f = new RecordFlow();
    expect(f.interrupt(0)).toBeNull();
    f.press(0);
    expect(f.interrupt(10)).toBe('cancel');
    f.press(20);
    expect(f.press(30)).toBe('cancel');
    f.press(40);
    f.tick(40 + COUNTDOWN_MS);
    expect(f.interrupt(5000)).toBe('stop');
    f.finished(false, 5100);
    expect(f.phase).toBe('idle');
  });
});

describe('WebM length', () => {
  const unknown = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  const ebml = [0x1a, 0x45, 0xdf, 0xa3, 0x80];
  const scale = [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]; // 1 ms
  const app = [0x57, 0x41, 0x82, 0x61, 0x62];
  const tracks = [0x16, 0x54, 0xae, 0x6b, 0x82, 0xec, 0x80];
  const cluster = [0x1f, 0x43, 0xb6, 0x75, ...unknown, 0xe7, 0x81, 0x00];
  const file = (info: number[], before: number[] = [], segmentSize = unknown) =>
    new Uint8Array([...ebml, 0x18, 0x53, 0x80, 0x67, ...segmentSize, ...before, 0x15, 0x49, 0xa9, 0x66, 0x80 | info.length, ...info, ...tracks, ...cluster]);

  it('adds the length to Info and leaves the rest as it was', () => {
    const out = withDuration(file([...scale, ...app]), 7500)!;
    const hex = Buffer.from(out).toString('hex');
    const at = hex.indexOf('448988') / 2;
    expect(at).toBeGreaterThan(0);
    expect(new DataView(out.buffer).getFloat64(at + 3)).toBe(7500);
    expect(hex.endsWith(Buffer.from([...tracks, ...cluster]).toString('hex'))).toBe(true);
    // Info's new size: what it held plus the 11 bytes added.
    expect(hex).toContain('1549a966' + `01${(scale.length + app.length + 11).toString(16).padStart(14, '0')}`);
    // Done once: a second time there is nothing to do.
    expect(withDuration(out, 9000)).toBeNull();
  });
  it('fills in an empty length', () => {
    const out = withDuration(file([...scale, 0x44, 0x89, 0x84, 0, 0, 0, 0]), 2000)!;
    expect(new DataView(out.buffer).getFloat32(Buffer.from(out).indexOf(Buffer.from([0x44, 0x89, 0x84])) + 3)).toBe(2000);
  });
  it('leaves alone files it could damage, and files that are not WebM', async () => {
    expect(withDuration(file([...scale], [0x11, 0x4d, 0x9b, 0x74, 0x80]), 1000)).toBeNull();
    expect(withDuration(file([...scale], [], [0xa0]), 1000)).toBeNull();
    expect(withDuration(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), 1000)).toBeNull();
    expect(withDuration(new Uint8Array(), 1000)).toBeNull();
    const other = new Blob(['hello'], { type: 'video/webm' });
    expect(await patchWebmDuration(other, 1000)).toBe(other);
  });
});
