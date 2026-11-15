import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@skillink/shared': `${root}packages/shared/src/index.ts`,
      '@skillink/core': `${root}packages/core/src/index.ts`,
      '@skillink/cli/run': `${root}apps/cli/src/run.ts`,
      '@skillink/cli': `${root}apps/cli/src/run.ts`,
      '@test-support': `${root}test/support/index.ts`,
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['test/support/setup.ts'],
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'apps/**/*.test.tsx'],
    testTimeout: 20_000,
  },
});
