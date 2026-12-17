/**
 * Prints pinch, point and tracking measurements on the pinch-test recordings
 * (tests/fixtures/pinch-test/*.json): `npm run eval:pinch`.
 * Set PINCH_EVAL=old,current,… to choose detectors (default: all).
 */
import { it } from 'vitest';
import { cleaningStats, loadPinchTest, DETECTORS, report, trackingReport } from '../tests/helpers/pinchReport';

it('pinch evaluation', () => {
  const which = (process.env.PINCH_EVAL ?? Object.keys(DETECTORS).join(',')).split(',');
  for (const device of ['laptop', 'phone'] as const) {
    const rec = loadPinchTest(device);
    console.log(`\n===== ${device} ===== cleaned: ${JSON.stringify(cleaningStats(device))}`);
    console.log(trackingReport(rec));
    for (const name of which) console.log(report(device, name, rec, DETECTORS[name]!()));
  }
});
