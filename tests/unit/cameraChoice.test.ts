/** Choosing between cameras: which are mirrored, asking for one exactly, and strings staying put on screen. */
import { describe, expect, it } from 'vitest';
import { isBackCamera, videoConstraints } from '../../src/camera/camera';
import { PlayPipeline } from '../../src/gestures/pipeline';
import { viewTransform } from '../../src/tracking/coords';
import { spaceToCanvas } from '../../src/tracking/space';

describe('cameras', () => {
  it('only a back camera is not mirrored: by what the browser says, else by its name', () => {
    expect(isBackCamera('environment', 'Caméra arrière')).toBe(true);
    expect(isBackCamera('user', 'Back Camera')).toBe(false);
    expect(isBackCamera(undefined, 'Back Ultra Wide Camera')).toBe(true);
    expect(isBackCamera(undefined, 'camera2 0, facing back')).toBe(true);
    expect(isBackCamera(undefined, 'Front Camera')).toBe(false);
    expect(isBackCamera(undefined, 'Logitech BRIO')).toBe(false);
    expect(isBackCamera(undefined, 'Feedback Cam')).toBe(false);
    expect(isBackCamera(undefined, '')).toBe(false);
  });

  it('a chosen camera is asked for exactly; otherwise the front one', () => {
    expect(videoConstraints(true, true, true, undefined, 'abc')).toMatchObject({ deviceId: { exact: 'abc' } });
    expect(videoConstraints(true, true, true, undefined, 'abc').facingMode).toBeUndefined();
    expect(videoConstraints(true).facingMode).toBe('user');
    expect(videoConstraints(true).deviceId).toBeUndefined();
  });

  it('strings stay where they are on screen from a mirrored camera to one that is not, and so does what Undo brings back', () => {
    const size = { width: 1280, height: 720 };
    const p = new PlayPipeline(() => size);
    p.act({ type: 'make', a: { x: -0.5, y: 0 }, b: { x: 0.1, y: 0.2 }, palm: 0.14, instrument: 'oud' }, 0);
    const board = p.engine.board;
    const onScreen = (mirrored: boolean) => {
      const v = viewTransform({ ...size, mirrored }, 844, 390);
      return board.strings.filter((s) => s.state === 'pinned').flatMap((s) => [s.a, s.b]).flatMap((q) => Object.values(spaceToCanvas(q, size, v)).map((n) => Math.round(n)));
    };
    const before = onScreen(true);
    const note = board.strings[0]!.note;
    p.act({ type: 'delete', stringId: 1 }, 100);
    board.flip();
    p.act({ type: 'undo' }, 200);
    expect(onScreen(false)).toEqual(before);
    expect(board.strings[0]!.note).toBe(note);
  });
});
