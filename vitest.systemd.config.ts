import { defineConfig } from 'vitest/config';

/**
 * Runs scripts/systemd in a container that boots a real systemd. Needs Docker.
 * Run: `yarn test:systemd`.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/systemd/**/*.test.ts'],
    hookTimeout: 300_000,
    testTimeout: 90_000,
    sequence: { concurrent: false },
  },
});
