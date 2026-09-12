import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const nodeTestAdapter = fileURLToPath(
  new URL('./tests/helpers/node-test-adapter.ts', import.meta.url),
);

/**
 * Vitest runs the suite in a plain Node environment on purpose.
 *
 * The app `vite.config.ts` starts the vinext + Cloudflare plugin chain
 * (workerd runner, D1/R2 bindings), which the unit and contract tests under
 * `tests/` never need and which breaks the vitest runner at startup.  This
 * config keeps `npx vitest run` hermetic: no app plugins, a `@` alias
 * matching tsconfig, and a `node:test` adapter so the existing node:test
 * style cases run unchanged (see tests/helpers/node-test-adapter.ts).
 */
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^node:test$/,
        replacement: nodeTestAdapter,
      },
      {
        find: /^@\/(.*)$/,
        replacement: fileURLToPath(new URL('./$1', import.meta.url)),
      },
    ],
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
