/// <reference types="vitest" />
import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173 },
  build: { chunkSizeWarningLimit: 2000 },
  // unit tests only: e2e/ holds the Playwright browser tests (npm run test:e2e)
  test: { include: ['tests/**/*.test.ts'] },
});
