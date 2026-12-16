/**
 * After a deploy, a browser that still holds the old page asks for script files the server no longer has
 * (Next.js "ChunkLoadError"). A single fresh load fixes it. These helpers decide when to reload, and make sure
 * the page reloads at most once in a short window so a real bug can never cause a reload loop.
 */

/** True when the error means the page's script files are out of date with the server (a new deploy). */
export function isStaleBuildError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (name === 'ChunkLoadError') return true;
  const text = typeof message === 'string' ? message : '';
  return /Loading (CSS )?chunk [\w-]+ failed/i.test(text)
    || /Failed to fetch dynamically imported module/i.test(text)
    || /Importing a module script failed/i.test(text);
}

/** How long a reload attempt blocks the next one. */
export const STALE_RELOAD_WINDOW_MS = 60_000;

/**
 * Whether to reload now, given when the last automatic reload happened (ms since epoch, or null).
 * Reloads only for a stale-build error and only if no automatic reload happened within the window.
 */
export function shouldReloadForStaleBuild(error: unknown, lastReloadAt: number | null, now: number): boolean {
  if (!isStaleBuildError(error)) return false;
  if (lastReloadAt === null || !Number.isFinite(lastReloadAt)) return true;
  return now - lastReloadAt < 0 || now - lastReloadAt > STALE_RELOAD_WINDOW_MS;
}
