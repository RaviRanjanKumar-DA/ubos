import type { Logger } from './logger';

/**
 * Runs background work again and again. An error (the database is away for a moment) is logged and the next round tries
 * again: an uncaught one would stop the whole server for every customer.
 */
export function every(ms: number, work: () => unknown, log: Pick<Logger, 'error'>): NodeJS.Timeout {
  return setInterval(async () => { try { await work(); } catch (e) { log.error(e instanceof Error ? e.message : String(e)); } }, ms);
}
