/**
 * Stand-ins for the trained pinch classifier, for the tests of the timing rules. Those use synthetic hands (a real
 * hand with a fingertip moved onto the thumb), which are not natural enough for the trained one. (It is tested on the
 * real recordings: pinchModel, pinchRegression, pickerMode and recognition tests.)
 */
import { GESTURES } from '../../src/gestures/config';
import type { PinchOptions } from '../../src/gestures/pinch';
import { CLASSES, type PinchModel } from '../../src/gestures/pinchModel';

/** A pinch where the thumb is near the finger's end: `features` are gaps in hand sizes, `mean` the gap read as 50–50, `width` how gradually. */
const byGap = (features: string[], mean: number[], width: number): PinchModel => ({
  kind: 'shared',
  features,
  classes: [...CLASSES],
  mean,
  std: features.map(() => width),
  w: features.map(() => -8 / features.length),
  v: features.map(() => 0),
  u: features.map(() => 0),
  bias: [0, 0, 0, 0],
});

/** Reads the gap in 3D and in the picture. */
export const SIMPLE: PinchOptions = { model: byGap(['padW', 'padI'], [0.35, 0.3], 0.4) };

/** Reads the picture alone. */
export const PICTURE_ONLY: PinchOptions = { model: byGap(['padI'], [0.3], 0.1) };

/** The picture alone, and never sure that there is no pinch: a contact the thumb hides, as real side-on landmarks show it. */
export const PICTURE_UNSURE: PinchOptions = { ...PICTURE_ONLY, cfg: { ...GESTURES.pinch, release: { ...GESTURES.pinch.release, noneOpen: 2 } } };
