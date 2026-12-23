/**
 * Draws the video's picture, only while a video is being made: the camera image as the camera gave it (no dark
 * wash, no colour change), the strings with a dark edge so they stay readable on a bright picture, note names, and
 * a small "made with Taut" mark. The hands' lines are optional. Buttons, messages and tags stay out.
 */
import { INSTRUMENTS, type InstrumentId } from '../model/instruments';
import type { DrawableString } from '../render/strings';
import { drawStrings } from '../render/strings';
import { drawEffects, type Particles } from '../render/particles';
import { drawTag } from '../render/tags';
import type { CanvasTheme } from '../render/theme';
import { toCanvas, type ViewTransform } from '../tracking/coords';
import { screenSegment, spaceToCanvas, type Pt } from '../tracking/space';
import { FINGERTIPS, FINGER_CONNECTIONS, PALM_CONNECTIONS, type HandFrame, type SourceInfo } from '../tracking/types';
import { drawScale, videoView, type VideoSize } from './layout';

/** A string as the screen draws it, with its ends in camera space (the video places them itself). */
export interface VideoString extends DrawableString {
  ends: { a: Pt; b: Pt };
}
export interface VideoHand {
  hand: HandFrame;
  opacity: number;
  colour: string;
}
export interface Scene {
  /** The camera, or null (no camera: strings on plain indigo). */
  video: HTMLVideoElement | null;
  source: Pick<SourceInfo, 'width' | 'height' | 'mirrored'>;
  strings: readonly VideoString[];
  hands: readonly VideoHand[];
  reducedMotion: boolean;
  glow: boolean;
  /** Loose sparks and dust (none: left out). */
  particles?: Particles;
}

const INDIGO = '#15132B';
const INK = '#1D1B3A';
const PAPER = '#FFF4E2';

/** One look for every video, whatever the device's light or dark setting: the bright strings. */
export const VIDEO_THEME: CanvasTheme = {
  mode: 'dark',
  background: INDIGO,
  ink: '#F4F2EC',
  muted: '#9C99AA',
  cameraWash: 'transparent',
  memphisInk: INK,
  memphisPaper: PAPER,
  instrument: Object.fromEntries(INSTRUMENTS.map((i) => [i.id, i.colour.dark])) as Record<InstrumentId, string>,
};

export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, now: number): void {
  const size: VideoSize = { width: ctx.canvas.width, height: ctx.canvas.height };
  const view = videoView(scene.source, size);
  const k = drawScale(size);
  ctx.fillStyle = INDIGO;
  ctx.fillRect(0, 0, size.width, size.height);
  drawCamera(ctx, scene.video, view, size);
  const band = drawBandsAround(ctx, view, size, k);
  drawMark(ctx, size, band, k);
  if (scene.hands.length) drawHands(ctx, scene.hands, view, k);
  const screen = { ...size, margin: 6 * k };
  const strings: DrawableString[] = [];
  for (const s of scene.strings) {
    const seg = screenSegment(s.ends, scene.source, view, screen);
    if (seg) strings.push({ ...s, a: seg[0], b: seg[1] });
  }
  drawStrings(ctx, strings, VIDEO_THEME, k, now, scene.reducedMotion, scene.glow, INK);
  if (scene.particles) drawEffects(ctx, scene.particles, (p) => spaceToCanvas(p, scene.source, view), VIDEO_THEME, k, now);
}

function drawCamera(ctx: CanvasRenderingContext2D, video: HTMLVideoElement | null, view: ViewTransform, size: VideoSize): void {
  if (!video || video.readyState < 2 || video.videoWidth === 0) return;
  ctx.save();
  if (view.mirrored) {
    // The view is centred, so mirroring about the middle keeps its place.
    ctx.translate(size.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, view.offsetX, view.offsetY, view.drawWidth, view.drawHeight);
  ctx.restore();
}

/** The room the image leaves: an outline along its edge and a little confetti. Returns the room's height or width. */
function drawBandsAround(ctx: CanvasRenderingContext2D, view: ViewTransform, size: VideoSize, k: number): { bottom: number; side: number } {
  const bottom = Math.max(0, view.offsetY);
  const side = Math.max(0, view.offsetX);
  if (bottom < 2 && side < 2) return { bottom: 0, side: 0 };
  ctx.save();
  ctx.fillStyle = PAPER;
  const w = 3 * k;
  if (bottom >= 2) {
    ctx.fillRect(0, bottom - w, size.width, w);
    ctx.fillRect(0, size.height - bottom, size.width, w);
  }
  if (side >= 2) {
    ctx.fillRect(side - w, 0, w, size.height);
    ctx.fillRect(size.width - side, 0, w, size.height);
  }
  const wide = bottom >= side;
  if (Math.max(bottom, side) >= 50 * k) {
    // The same pieces on both bands; the one before the image and the one after it are turned around.
    for (const [from, flip] of [[0, false], [wide ? size.height - bottom : size.width - side, true]] as const) {
      CONFETTI.forEach(([along, across], i) => {
        if (flip && wide && i === 2) return; // the mark's place
        const a = (flip ? 1 - along : along) * (wide ? size.width : size.height);
        const b = from + (flip ? 1 - across : across) * (wide ? bottom : side);
        confetti(ctx, i, wide ? a : b, wide ? b : a, k);
      });
    }
  }
  ctx.restore();
  return { bottom, side };
}

/** Places along and across a band. */
const CONFETTI: readonly (readonly [number, number])[] = [[0.1, 0.42], [0.3, 0.66], [0.52, 0.3], [0.72, 0.64], [0.9, 0.36]];

function confetti(ctx: CanvasRenderingContext2D, i: number, x: number, y: number, k: number): void {
  const r = 9 * k;
  ctx.lineWidth = 3.5 * k;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  switch (i) {
    case 0: // ring
      ctx.strokeStyle = '#FF8FB8';
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 1: // squiggle
      ctx.strokeStyle = '#22C3A6';
      for (let j = 0; j <= 24; j++) ctx.lineTo(x + (j / 12 - 1) * r * 2, y + Math.sin((j / 24) * Math.PI * 4) * r * 0.5);
      ctx.stroke();
      break;
    case 2: // half circle
      ctx.fillStyle = '#FFC93C';
      ctx.arc(x, y, r * 1.2, 0, Math.PI);
      ctx.fill();
      break;
    case 3: // zigzag
      ctx.strokeStyle = '#9B7BFF';
      for (let j = 0; j <= 5; j++) ctx.lineTo(x + (j / 2.5 - 1) * r * 1.8, y + (j % 2 ? -r : r) * 0.5);
      ctx.stroke();
      break;
    default: // triangle
      ctx.fillStyle = '#FF6B5B';
      ctx.moveTo(x + r, y - r);
      ctx.lineTo(x + r * 0.7, y + r);
      ctx.lineTo(x - r, y + r * 0.2);
      ctx.fill();
  }
}

/** Under the strings: in the room below the image where there is some, else in the bottom right corner. */
function drawMark(ctx: CanvasRenderingContext2D, size: VideoSize, band: { bottom: number }, k: number): void {
  const inBand = band.bottom >= 50 * k;
  const x = inBand ? size.width / 2 : size.width - 74 * k;
  const y = inBand ? size.height - band.bottom * 0.5 : size.height - 24 * k;
  drawTag(ctx, 'made with Taut', x, y, { fill: PAPER, text: INK, shadow: inBand ? '#FF6B5B' : INK, size: 13 }, VIDEO_THEME, k);
}

function drawHands(ctx: CanvasRenderingContext2D, hands: readonly VideoHand[], view: ViewTransform, k: number): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const h of hands) {
    const pts = h.hand.landmarks.map((p) => toCanvas(p, view));
    ctx.globalAlpha = h.opacity;
    // A dark edge first, then the colour.
    for (const [colour, extra] of [[INK, 2.5], [h.colour, 0]] as const) {
      ctx.strokeStyle = ctx.fillStyle = colour;
      ctx.lineWidth = (1.5 + extra) * k;
      ctx.beginPath();
      for (const [a, b] of [...PALM_CONNECTIONS, ...FINGER_CONNECTIONS]) {
        ctx.moveTo(pts[a]!.x, pts[a]!.y);
        ctx.lineTo(pts[b]!.x, pts[b]!.y);
      }
      ctx.stroke();
      ctx.beginPath();
      pts.forEach((p, i) => {
        const r = ((FINGERTIPS as readonly number[]).includes(i) ? 4.5 : 2.5) * k + (extra * k) / 2;
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      });
      ctx.fill();
    }
  }
  ctx.restore();
}
