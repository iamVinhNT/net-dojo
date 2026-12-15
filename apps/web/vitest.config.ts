import { defineProject } from 'vitest/config';
import path from 'node:path';

export default defineProject({
  test: {
    name: 'web',
    environment: 'jsdom',
    setupFiles: [path.resolve(import.meta.dirname, 'test/setup.ts')],
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx', 'test/**/*.spec.ts', 'test/**/*.spec.tsx'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@net-dojo/shared': path.resolve(import.meta.dirname, '../../packages/shared/src/index.ts'),
    },
  },
});
