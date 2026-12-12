import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.js'],
    environment: 'node',
    testTimeout: 60000,
    // a beforeAll that starts the whole engine (startHive loads about 66 plug-ins with dynamic imports, each
    // transformed on first use) needs as long as a test on a cold, busy runner; the 10 s default timed out on Windows
    hookTimeout: 60000,
    pool: 'forks'
  }
});
