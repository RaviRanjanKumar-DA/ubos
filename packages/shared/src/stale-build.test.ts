import { describe, expect, it } from 'vitest';
import { isStaleBuildError, shouldReloadForStaleBuild, STALE_RELOAD_WINDOW_MS } from './stale-build';

describe('stale build', () => {
  it('spots chunk load errors', () => {
    expect(isStaleBuildError({ name: 'ChunkLoadError', message: 'x' })).toBe(true);
    expect(isStaleBuildError(new Error('Loading chunk 3835 failed.\n(error: https://ubos.in/_next/static/chunks/3835-f.js)'))).toBe(true);
    expect(isStaleBuildError(new Error('Loading CSS chunk app-layout failed'))).toBe(true);
    expect(isStaleBuildError(new TypeError('Failed to fetch dynamically imported module: https://x/y.js'))).toBe(true);
    expect(isStaleBuildError(new TypeError('Importing a module script failed.'))).toBe(true);
  });
  it('ignores ordinary bugs and junk', () => {
    expect(isStaleBuildError(new TypeError("Cannot read properties of undefined (reading 'split')"))).toBe(false);
    expect(isStaleBuildError(null)).toBe(false);
    expect(isStaleBuildError('ChunkLoadError')).toBe(false);
    expect(isStaleBuildError({ message: 42 })).toBe(false);
  });
  it('reloads at most once per window', () => {
    const e = { name: 'ChunkLoadError' };
    expect(shouldReloadForStaleBuild(e, null, 1_000_000)).toBe(true);
    expect(shouldReloadForStaleBuild(e, 1_000_000 - 5_000, 1_000_000)).toBe(false);
    expect(shouldReloadForStaleBuild(e, 1_000_000 - STALE_RELOAD_WINDOW_MS - 1, 1_000_000)).toBe(true);
    expect(shouldReloadForStaleBuild(e, Number.NaN, 1_000_000)).toBe(true);
    expect(shouldReloadForStaleBuild(e, 2_000_000, 1_000_000)).toBe(true); // clock moved back
    expect(shouldReloadForStaleBuild(new Error('boom'), null, 1_000_000)).toBe(false);
  });
});
