import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const clientDir = path.dirname(fileURLToPath(import.meta.url));
const sharedEntry = path.resolve(clientDir, '../../packages/shared/src/index.ts');

export default defineConfig({
  resolve: {
    alias: {
      '@fps/shared': sharedEntry,
    },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});
