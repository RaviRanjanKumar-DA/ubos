import { resolve } from 'path';
import { config } from 'dotenv';
config({ path: resolve(__dirname, '../../../.env') });
process.env.TZ = 'Asia/Kolkata'; // every "today", due time and date filter is IST, whatever clock the server runs on

import { syncPermissionCatalog } from '@ubos/database';
import { Logger } from './common/logger';
import { DbService } from './common/db.service';
import { assertKeyRing, assertStrongSecrets } from './common/env';
import { keyRing } from './auth/crypto';
import { ServerSettings } from './common/server-settings';
import { SessionService } from './auth/sessions';
import { TenantAuthGuard } from './common/auth.guard';
import { TenantMiddleware } from './common/tenant.middleware';
import { createHttpApp } from './http/app';
import { Container } from './http/container';
import { expressErrorHandler } from './http/errors';
import { NotFoundException } from './http/exceptions';
import { healthRouter } from './http/health';
import { buildRouter } from './http/router';
import { expressRoutes } from './routes';
import { registerServices } from './services';

async function bootstrap() {
  for (const key of ['APP_DATABASE_URL', 'PLATFORM_DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_PLATFORM_SECRET']) {
    if (!process.env[key]) throw new Error(`Missing environment variable ${key}`);
  }
  for (const key of ['ENCRYPTION_KEY']) {
    if (!process.env[key]) throw new Error(`Missing environment variable ${key}`);
  }
  assertStrongSecrets();
  assertKeyRing();
  keyRing(); // fails fast on a malformed key

  const services = new Container();
  registerServices(services);
  const db = services.get(DbService);
  const authGuard = new TenantAuthGuard(services.get(SessionService), db);
  const tenant = new TenantMiddleware(db);

  // http/app.ts holds the security layers every request passes before any route.
  const { app, lanAccess } = createHttpApp();
  app.use(healthRouter(db));
  app.use(buildRouter(expressRoutes, services.get, {
    tenant: (req, _res, next) => { tenant.resolve(req).then(() => next(), next); },
    authorize: (req, rules) => authGuard.check(req, rules),
  }));
  // Anything else: the same JSON 404 as every other error.
  app.use((req, _res, next) => next(new NotFoundException(`Cannot ${req.method} ${req.path}`)));
  app.use(expressErrorHandler);

  // Before anything sends or connects. A problem here must not keep the server down: it then runs on its own settings.
  await services.get(ServerSettings).load().catch((e: Error) => Logger.error(`Connection keys from the console were not loaded: ${e.message}`, 'Bootstrap'));
  await services.start(); // background runners (campaigns, dialer, reminders, sweepers…)
  const added = await syncPermissionCatalog(db.platform);
  if (added) Logger.log(`Granted ${added} new permission(s) to Organization Admin roles`, 'Bootstrap');
  const port = Number(process.env.API_PORT ?? 4000);
  app.listen(port, () => {
    Logger.log(`UBOS API listening on http://localhost:${port}${lanAccess ? ' (also from this Wi-Fi / hotspot)' : ''}`, 'Bootstrap');
  });
}
bootstrap();
