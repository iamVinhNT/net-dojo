import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'int',
    environment: 'node',
    include: ['tests/int/**/*.int.test.ts'],
    globalSetup: ['./tests/int/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
