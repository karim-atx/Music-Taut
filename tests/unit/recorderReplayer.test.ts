import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FrameStats } from '../../src/dev/debugOverlay';
import { LandmarkRecorder } from '../../src/dev/recorder';
import { parseRecording } from '../../src/dev/recordingFormat';
import { Replayer } from '../../src/dev/replayer';

const fixture = parseRecording(
  JSON.parse(readFileSync(new URL('../fixtures/synthetic-two-hands.json', import.meta.url), 'utf8')),
);
const hands = fixture.frames[0]!.hands;

describe('LandmarkRecorder', () => {
  it('saves source info, timestamps relative to start, handedness and a dated file name', () => {
    const rec = new LandmarkRecorder();
    rec.start({ width: 1280, height: 720, mirrored: true, frameRate: 60 }, 1000, new Date(2026, 11, 17, 2, 15));
    rec.add(hands, 1000, 11.26);
    rec.add([], 1016.7);
    rec.add(hands, 1033.3);
    const out = rec.stop()!;
    expect(out.fileName).toBe('taut-recording-2026-12-17-0215.json');
    expect(out.recording.source).toEqual({ width: 1280, height: 720, mirrored: true, frameRate: 60 });
    expect(out.recording.frames.map((f) => f.t)).toEqual([0, 16.7, 33.3]);
    expect(out.recording.frames[0]!.detectionMs).toBe(11.3);
    expect(out.recording.frames[2]!.hands[1]!.handedness).toEqual({ label: 'Right', score: 0.98 });
    // What it writes, the replayer can read.
    expect(parseRecording(JSON.parse(JSON.stringify(out.recording))).frames).toHaveLength(3);
    expect(rec.isRecording).toBe(false);
  });

  it('ignores frames when not recording', () => {
    const rec = new LandmarkRecorder();
    rec.add(hands, 0);
    expect(rec.frameCount).toBe(0);
    expect(rec.stop()).toBeNull();
  });
});

describe('Replayer', () => {
  it('plays frames on their own timestamps', () => {
    const r = new Replayer(fixture, false);
    r.start(500);
    expect(r.frameAt(500)!.index).toBe(0);
    expect(r.frameAt(500 + fixture.frames[1]!.t)!.index).toBe(1);
    expect(r.frameAt(500 + fixture.frames[14]!.t)!.index).toBe(14);
    expect(r.frameAt(500 + r.duration + 1)).toBeNull();
  });

  it('loops when asked', () => {
    const r = new Replayer(fixture, true);
    r.start(0);
    const period = r.duration + r.duration / 14;
    expect(r.frameAt(period + 1)!.index).toBe(0);
  });
});

describe('FrameStats', () => {
  it('counts frames in the last second and averages detection time', () => {
    const s = new FrameStats();
    // 40 fps for 2 s: frames at 0, 25, ... 2000 ms. The last second (1000..2000) holds 41.
    for (let i = 0; i <= 80; i++) s.add(i * 25, 10 + (i % 2));
    expect(s.fps).toBe(41);
    expect(s.detectionMs).toBeCloseTo(10.5, 1);
  });
});
