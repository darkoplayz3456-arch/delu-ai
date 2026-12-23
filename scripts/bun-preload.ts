import { plugin } from 'bun';

/**
 * Bun preload that stubs the `server-only` package so server libs (secrets,
 * db, netlify, vmfs) can be exercised directly in probe scripts:
 *   bun --preload scripts/bun-preload.ts scripts/<probe>.ts
 */
plugin({
  name: 'stub-server-only',
  setup(build) {
    build.module('server-only', () => ({
      exports: { default: undefined },
      loader: 'object',
    }));
  },
});
