import 'reflect-metadata';
import { resolve } from 'path';
import { config } from 'dotenv';
config({ path: resolve(__dirname, '../../../.env') });
process.env.TZ = 'Asia/Kolkata'; // every "today", due time and date filter is IST, whatever clock the server runs on

import { Logger } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { DbService } from './common/db.service';
import { syncPermissionCatalog } from '@ubos/database';
import { assertKeyRing, assertStrongSecrets } from './common/env';
import { keyRing } from './auth/crypto';
import { createHttpApp } from './http/app';
import { healthRouter } from './http/health';
import { buildRouter, type Resolve } from './http/router';
import { expressRoutes } from './routes';
import { TenantAuthGuard } from './common/auth.guard';
import { TenantMiddleware } from './common/tenant.middleware';
import { SessionService } from './auth/sessions';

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
  // The API is an Express app (http/app.ts holds the security layers every request passes). Routes already moved to
  // Express routers are mounted first; the Nest modules not yet moved run on the same Express instance, after them.
  const { app: http, lanAccess } = createHttpApp();
  // rawBody: webhook signatures (WhatsApp / Meta) are checked against the exact bytes received.
  const app = await NestFactory.create(AppModule, new ExpressAdapter(http), { rawBody: true });
  const db = app.get(DbService);
  http.use(healthRouter(db));
  // Shared services still live in the Nest container until every module has moved.
  const get: Resolve = (cls) => app.get(cls as never, { strict: false });
  const authGuard = new TenantAuthGuard(app.get(Reflector), get(SessionService), db);
  const tenant = new TenantMiddleware(db);
  http.use(buildRouter(expressRoutes, get, {
    tenant: (req, _res, next) => { tenant.resolve(req).then(() => next(), next); },
    authorize: (req, rules) => authGuard.check(req, rules),
  }));
  const added = await syncPermissionCatalog(db.platform);
  if (added) Logger.log(`Granted ${added} new permission(s) to Organization Admin roles`, 'Bootstrap');
  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port);
  Logger.log(`UBOS API listening on http://localhost:${port}${lanAccess ? ' (also from this Wi-Fi / hotspot)' : ''}`, 'Bootstrap');
}
bootstrap();
