#!/usr/bin/env node
// Self-hosted UBOS: database setup, run by the "setup" service before the API starts (every start and every update).
// 1. Applies pending migrations (prisma migrate deploy). 2. Only on an empty database: loads the starting data in clean
// mode (plans, permissions, the Platform Owner from SEED_OWNER_EMAIL / SEED_PASSWORD; no demo organizations).
// The seed is never run again once a Platform Owner exists, because it replaces all data.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const run = (cmd, args, env = process.env) => {
  const r = spawnSync(cmd, args, { stdio: 'inherit', env, cwd: '/app/packages/database' });
  if (r.status !== 0) { console.error(`${cmd} ${args.join(' ')} failed`); process.exit(r.status ?? 1); }
};

run('/app/node_modules/.bin/prisma', ['migrate', 'deploy', '--schema', 'prisma/schema.prisma']);
const { PrismaClient } = require('/app/node_modules/@prisma/client');
const db = new PrismaClient();
const owners = await db.platformUser.count();
await db.$disconnect();
if (owners) { console.log('Database up to date.'); process.exit(0); }
if (!process.env.SEED_PASSWORD || process.env.SEED_PASSWORD.length < 12) { console.error('SEED_PASSWORD (at least 12 characters) is needed for the first start.'); process.exit(1); }
run('/app/node_modules/.bin/tsx', ['prisma/seed.ts'], { ...process.env, SEED_MODE: 'clean' });
console.log('First start: Platform Owner created. Sign in to the Platform Console and change the password.');
