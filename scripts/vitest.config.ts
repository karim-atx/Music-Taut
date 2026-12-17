/**
 * Runs the offline scripts in scripts/*.script.ts with the same TypeScript
 * setup as the tests (no extra tools): `npm run eval:pinch`, `npm run train:pinch`.
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['scripts/**/*.script.ts'],
    environment: 'node',
    testTimeout: 600_000,
    silent: false,
  },
});
