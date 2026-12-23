/** Prints pinch, point and tracking measurements on the pinch-test recordings (tests/fixtures/pinch-test/): `npm run eval:pinch`. */
import { it } from 'vitest';
import { PinchTracker } from '../src/gestures/pinch';
import { evaluate } from '../tests/helpers/pinchEval';
import { loadPinchTest, table, trackingReport } from '../tests/helpers/pinchReport';

it('pinch evaluation', () => {
  for (const device of ['laptop', 'laptop-2', 'phone', 'phone-2'] as const) {
    const rec = loadPinchTest(device);
    console.log(`\n===== ${device} =====\n${trackingReport(rec)}\n${table(device, evaluate(rec, new PinchTracker()))}`);
  }
});
