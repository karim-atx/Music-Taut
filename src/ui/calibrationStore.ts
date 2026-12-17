/**
 * Stores the personal pinch calibration on this device (localStorage). Every
 * call is wrapped: private browsing or blocked storage just means no stored
 * calibration, and the app works the same without it.
 */
import { parseCalibration, type PinchCalibration } from '../gestures/calibration';

const KEY = 'taut.pinchCalibration.v1';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadCalibration(): PinchCalibration | null {
  try {
    const raw = storage()?.getItem(KEY);
    return raw ? parseCalibration(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function saveCalibration(c: PinchCalibration): void {
  try {
    storage()?.setItem(KEY, JSON.stringify(c));
  } catch {
    // Not stored: it still applies until the page is closed.
  }
}

export function clearCalibration(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Nothing stored.
  }
}
