import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.{ts,tsx}', 'apps/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    restoreMocks: true,
    clearMocks: true,
    setupFiles: ['./vitest.setup.ts'],
  },
});
