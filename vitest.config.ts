import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Une seule base PostgreSQL embarquée est partagée : les fichiers passent un par un.
    fileParallelism: false,
    pool: 'forks',
    maxWorkers: 1,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    globalSetup: 'tests/helpers/global-setup.ts',
    setupFiles: ['tests/helpers/env.ts'],
    reporters: ['default'],
  },
});
