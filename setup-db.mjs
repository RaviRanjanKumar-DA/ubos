#!/usr/bin/env node
/**
 * Database setup for hosts where UBOS gets no PostgreSQL superuser (cPanel shared / reseller hosting).
 * See docs/DEPLOY_CPANEL.md.
 *
 * What it does, safe to run again after every update:
 *  1. Applies pending Prisma migrations (same _prisma_migrations bookkeeping as `prisma migrate deploy`).
 *     The runtime role names in the SQL (ubos_app, ubos_platform) are swapped for the users in
 *     APP_DATABASE_URL / PLATFORM_DATABASE_URL, because cPanel only allows prefixed names (cosmicco_...).
 *  2. Replaces what BYPASSRLS / a superuser owner give on a normal install: on every table with row-level
 *     security, a policy that lets the platform user and the migration owner see all rows. The tenant user
 *     (APP_DATABASE_URL) stays fully filtered by tenant.
 *  3. With --seed, and only while the database has no organizations: loads the starting data (plans, permissions,
 *     Platform Owner, Tenant #1). Logins use SEED_PASSWORD from .env.
 *
 * Usage: node setup-db.mjs [--seed [--clean]]      (reads .env next to this file or two folders up)
 *        --clean: Platform Owner, plans and permissions only, no demo organizations or sample data.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// ── .env (no dependency on dotenv) ──
for (const p of [join(here, '.env'), resolve(here, '../../.env')]) {
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    let v = m[2];
    if (/^".*"$|^'.*'$/.test(v)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    process.env[m[1]] = v;
  }
  break;
}

const need = (k) => {
  if (!process.env[k]) { console.error(`Missing ${k} in .env`); process.exit(1); }
  return process.env[k];
};
// Checks a database address and explains what is wrong without printing the password.
const masked = (v) => v.replace(/^(postgres(?:ql)?:\/\/[^:@/]*:)(.*)(@[^@]*)$/, '$1****$3');
const dbUser = (key) => {
  const v = need(key);
  let u;
  try { u = new URL(v); } catch { u = null; }
  const problems = [];
  if (!/^postgres(ql)?:\/\//.test(v)) problems.push('it must start with postgresql://');
  if (/\s/.test(v)) problems.push('it contains a space');
  if ((v.match(/@/g) || []).length !== 1) problems.push('it must contain exactly one @ (the password may not contain @)');
  if (/CHANGE_ME/.test(v)) problems.push('CHANGE_ME is still there');
  if (!u) problems.push('the password may only contain letters and digits (no # % / ? : @)');
  if (u && !u.username) problems.push('the user name is missing');
  if (problems.length) {
    console.error(`${key} is not a valid database address: ${problems.join('; ')}.`);
    console.error(`It reads (password hidden): ${masked(v)}`);
    console.error('Expected: postgresql://USER:PASSWORD@localhost:5432/cosmicco_ubos');
    process.exit(1);
  }
  return decodeURIComponent(u.username);
};
dbUser('DATABASE_URL');
const ownerUrl = need('DATABASE_URL');
const appRole = dbUser('APP_DATABASE_URL');
const platformRole = dbUser('PLATFORM_DATABASE_URL');
const ident = (s) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(s)) { console.error(`Unexpected role name "${s}" (use lowercase letters, digits and _)`); process.exit(1); }
  return s;
};
ident(appRole); ident(platformRole);

const migrationsDir = [join(here, 'migrations'), resolve(here, '../../packages/database/prisma/migrations')].find(existsSync);
if (!migrationsDir) { console.error('migrations folder not found'); process.exit(1); }

const { Client } = require('pg');
const db = new Client({ connectionString: ownerUrl });
await db.connect();
const q = (sql, params) => db.query(sql, params);

try {
  const me = (await q('SELECT current_user AS u')).rows[0].u;
  console.log(`Connected as ${me}. Tenant user: ${appRole}. Platform user: ${platformRole}.`);

  // ── 1. migrations ──
  await q(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
    "id" VARCHAR(36) PRIMARY KEY NOT NULL, "checksum" VARCHAR(64) NOT NULL, "finished_at" TIMESTAMPTZ,
    "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(), "applied_steps_count" INTEGER NOT NULL DEFAULT 0)`);
  const done = new Set((await q(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)).rows.map((r) => r.migration_name));
  const failed = (await q(`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL`)).rows;
  if (failed.length) {
    console.error(`A previous run failed in migration ${failed[0].migration_name}. Fix the cause, delete that row from _prisma_migrations, then run again.`);
    process.exit(1);
  }
  const names = readdirSync(migrationsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  let applied = 0;
  for (const name of names) {
    if (done.has(name)) continue;
    const file = join(migrationsDir, name, 'migration.sql');
    if (!existsSync(file)) continue;
    const original = readFileSync(file, 'utf8');
    const sql = original.replace(/\bubos_platform\b/g, platformRole).replace(/\bubos_app\b/g, appRole);
    const id = randomUUID();
    await q(`INSERT INTO "_prisma_migrations" (id, checksum, migration_name, started_at) VALUES ($1, $2, $3, now())`,
      [id, createHash('sha256').update(original).digest('hex'), name]);
    try {
      await q(`BEGIN;\n${sql}\n;COMMIT;`);
    } catch (e) {
      await q('ROLLBACK').catch(() => {});
      await q(`DELETE FROM "_prisma_migrations" WHERE id = $1`, [id]);
      console.error(`\nMigration ${name} failed: ${e.message}`);
      if (/permission denied|must be owner|superuser/i.test(e.message)) console.error('This needs a privilege your database user does not have. Send this message to your hosting support.');
      process.exit(1);
    }
    await q(`UPDATE "_prisma_migrations" SET finished_at = now(), applied_steps_count = 1 WHERE id = $1`, [id]);
    applied++;
    console.log(`  applied ${name}`);
  }
  console.log(applied ? `${applied} migration(s) applied.` : 'Database schema already up to date.');

  // ── 2. platform + owner access on row-level-security tables (instead of BYPASSRLS / superuser) ──
  const tables = (await q(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity ORDER BY 1`)).rows.map((r) => r.relname);
  let added = 0;
  for (const t of tables) {
    const have = new Set((await q(`SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = $1`, [t])).rows.map((r) => r.policyname));
    const tq = `"${t.replace(/"/g, '""')}"`;
    if (!have.has('platform_access')) {
      await q(`CREATE POLICY platform_access ON ${tq} FOR ALL TO ${platformRole} USING (true) WITH CHECK (true)`); added++;
    }
    if (!have.has('owner_access')) {
      await q(`CREATE POLICY owner_access ON ${tq} FOR ALL TO CURRENT_USER USING (true) WITH CHECK (true)`); added++;
    }
  }
  console.log(`Row-level security: ${tables.length} tables checked, ${added} access rule(s) added for ${platformRole} and ${me}.`);

  // ── 3. starting data ──
  if (process.argv.includes('--seed')) {
    const orgs = Number((await q(`SELECT count(*)::int AS n FROM "Tenant"`)).rows[0].n);
    const owners = Number((await q(`SELECT count(*)::int AS n FROM "PlatformUser"`)).rows[0].n);
    if (orgs > 0 || owners > 0) {
      console.log(`Seed skipped: the database already has ${orgs} organization(s) and ${owners} Platform Console login(s). (Seeding wipes everything, so it only runs on an empty database.)`);
    } else if (!process.env.SEED_PASSWORD || process.env.SEED_PASSWORD.length < 12) {
      console.error('Seed needs SEED_PASSWORD in .env (at least 12 characters). It becomes the first password of every starting login.');
      process.exit(1);
    } else {
      const seed = [join(here, 'seed.cjs'), resolve(here, '../../packages/database/dist-seed/seed.cjs')].find(existsSync);
      if (!seed) { console.error('seed.cjs not found'); process.exit(1); }
      console.log('Loading starting data...');
      // --clean: no demo organizations or sample data (see SEED_MODE in prisma/seed.ts).
      const env = process.argv.includes('--clean') ? { ...process.env, SEED_MODE: 'clean' } : process.env;
      const r = spawnSync(process.execPath, ['--disable-wasm-trap-handler', seed], { stdio: 'inherit', env, cwd: dirname(seed) });
      if (r.status !== 0) process.exit(r.status ?? 1);
    }
  }
  console.log('Done.');
} finally {
  await db.end();
}
