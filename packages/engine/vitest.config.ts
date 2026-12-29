import { defineConfig } from 'vitest/config';

// The long tests take up to 6 seconds on a slow CI machine
export default defineConfig({ test: { globals: true, testTimeout: 20_000 } });
