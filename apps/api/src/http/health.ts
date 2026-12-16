import { Router } from 'express';
import type { DbService } from '../common/db.service';
import { appVersion } from '../common/self-host';
import { expressErrorHandler } from './errors';
import { handle } from './handle';

/** GET /health — used by the uptime cron and the deploy check. Touches the database so a dead connection shows. */
export function healthRouter(db: DbService): Router {
  const r = Router();
  r.get('/health', handle(async () => {
    await db.app.$queryRaw`SELECT 1`;
    return { status: 'ok', version: appVersion(), time: new Date().toISOString() };
  }));
  r.use(expressErrorHandler);
  return r;
}
