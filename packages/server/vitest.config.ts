import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@plansays/coach': fileURLToPath(new URL('../coach/src/index.ts', import.meta.url)),
      '@plansays/engine': fileURLToPath(new URL('../engine/src/index.ts', import.meta.url)),
      '@plansays/text': fileURLToPath(new URL('../text/src/index.ts', import.meta.url)),
      '@plansays/training': fileURLToPath(new URL('../training/src/index.ts', import.meta.url)),
    },
  },
  // The long tests take up to 6 seconds on a slow CI machine
  test: { globals: true, testTimeout: 20_000 },
});
