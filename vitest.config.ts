import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'apps/api/test/**/*.test.ts',
            'packages/shared/test/**/*.test.ts',
            'tests/unit/**/*.test.ts',
          ],
          exclude: ['**/node_modules/**', '**/dist/**', '**/.data/**'],
        },
        resolve: {
          alias: {
            '@net-dojo/shared': path.resolve(import.meta.dirname, 'packages/shared/src/index.ts'),
          },
        },
      },
      'apps/web/vitest.config.ts',
    ],
  },
});
