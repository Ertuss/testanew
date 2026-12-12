import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const sharedEntry = path.resolve(rootDir, 'packages/shared/src/index.ts');

export default defineConfig({
  test: {
    projects: [
      {
        resolve: {
          alias: {
            '@fps/shared': sharedEntry,
          },
        },
        test: {
          name: 'unit',
          environment: 'node',
          include: [
            'packages/**/*.test.ts',
            'apps/**/*.test.ts',
            'tests/**/*.test.ts',
          ],
          exclude: [
            '**/node_modules/**',
            '**/dist/**',
            'extensions/**',
            '**/*.integration.test.ts',
          ],
        },
      },
      {
        resolve: {
          alias: {
            '@fps/shared': sharedEntry,
          },
        },
        test: {
          name: 'integration',
          environment: 'node',
          include: [
            'packages/**/*.integration.test.ts',
            'apps/**/*.integration.test.ts',
            'tests/**/*.integration.test.ts',
          ],
          exclude: [
            '**/node_modules/**',
            '**/dist/**',
            'extensions/**',
          ],
        },
      },
    ],
  },
});
