import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['./tests/setup.ts'],
    passWithNoTests: false,
    maxWorkers: 1,
    pool: 'forks',
    testTimeout: 30000,
  },
});
