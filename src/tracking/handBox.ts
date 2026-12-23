/** A hand in the camera image: its size, and how much of it is cut off at the edge. Pure. */
import { FINGERTIPS, type HandFrame } from './types';

/** Size of a hand as a share of the frame's height: the longer side of its bounding box (x scaled to y by `aspect`). */
export function handSize(hand: HandFrame, aspect: number): number {
  if (!hand.landmarks.length) return 0;
  const xs = hand.landmarks.map((p) => p.x);
  const ys = hand.landmarks.map((p) => p.y);
  return Math.max((Math.max(...xs) - Math.min(...xs)) * aspect, Math.max(...ys) - Math.min(...ys));
}

/** Landmarks of a hand outside the camera image (x or y outside 0..1): MediaPipe's guesses for a hand cut off at the edge. */
export function landmarksOutside(hand: HandFrame): number {
  let n = 0;
  for (const p of hand.landmarks) if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) n++;
  return n;
}

/** Of the thumb tip and the four fingertips, how many lie outside the camera image. */
export function tipsOutside(hand: HandFrame): number {
  let n = 0;
  for (const i of FINGERTIPS) {
    const p = hand.landmarks[i];
    if (p && (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) n++;
  }
  return n;
}
