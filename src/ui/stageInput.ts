/**
 * Listens to fingers and the mouse on the camera view and hands them to the touch gestures (gestures/touch.ts).
 * Only here is the page kept from scrolling or zooming; everywhere else the browser's own gestures still work.
 */
import type { TouchGestures, TouchIntent, TouchPoint, TouchString } from '../gestures/touch';

export function listenToStage(
  canvas: HTMLCanvasElement,
  gestures: TouchGestures,
  strings: () => readonly TouchString[],
  active: () => boolean,
  /** May the mouse play with no button down? */
  hovers: () => boolean,
  onIntents: (intents: readonly TouchIntent[], now: number) => void,
): void {
  const point = (e: PointerEvent): TouchPoint => {
    const r = canvas.getBoundingClientRect();
    return { id: e.pointerId, x: e.clientX - r.left, y: e.clientY - r.top, mouse: e.pointerType === 'mouse', t: performance.now() };
  };
  const send = (intents: readonly TouchIntent[]) => {
    if (intents.length) onIntents(intents, performance.now());
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!active() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    // Moves keep coming when the finger runs over a button or off the page.
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone: its 'up' follows.
    }
    send(gestures.down(point(e), strings()));
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      if (active() && hovers()) send(gestures.hover(point(e)));
    } else send(gestures.move(point(e)));
  });
  canvas.addEventListener('pointerup', (e) => send(gestures.up(point(e))));
  canvas.addEventListener('pointercancel', (e) => send(gestures.cancel(e.pointerId)));
  // Safari: `touch-action: none` (app.css) stops scrolling; these stop its page zoom and long-press menu here.
  for (const type of ['touchstart', 'gesturestart', 'contextmenu']) canvas.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}
