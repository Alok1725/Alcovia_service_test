import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.js'],
    setupFiles: ['tests/setup.js'],
    // Each test file builds its own app with its own temporary action log,
    // so files can run in parallel without sharing state.
    restoreMocks: true,
  },
});
