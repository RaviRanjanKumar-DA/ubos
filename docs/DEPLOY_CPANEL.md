# Deploying UBOS on cPanel shared / reseller hosting

For hosts that give no PostgreSQL superuser, no root and no always-on process: cPanel with CloudLinux
"Setup Node.js App" (Passenger) and cPanel PostgreSQL. Tested against PostgreSQL 15 and Node 22 under a 4 GB
per-process address-space limit. A VPS with Docker remains the better home for real customers; this path is for
testing and early use.

## What is different from a normal install

| Normal install | cPanel install | Where |
|---|---|---|
| Roles `ubos_app` / `ubos_platform` created by migrations | cPanel users (`<prefix>_ubosapp`, `<prefix>_ubosplat`); `setup-db.mjs` swaps the names in the migration SQL | `scripts/cpanel/setup-db.mjs` |
| `ubos_platform` has `BYPASSRLS`; owner is a superuser | `platform_access` and `owner_access` policies (`USING (true)`) on every RLS table, re-checked after each migration run. The tenant user stays fully filtered. | `setup-db.mjs` |
| `prisma migrate deploy` | `setup-db.mjs` applies the same migration files and keeps `_prisma_migrations` in the same format | `setup-db.mjs` |
| Prisma native query engine | CloudLinux thread / memory limits stop it, so the package generates the client with `engineType = "client"` and connects through `@prisma/adapter-pg` when `PRISMA_DRIVER_ADAPTER=pg` | `packages/database/src/client.ts` |
| — | `NODE_OPTIONS=--disable-wasm-trap-handler` on both Node apps, and the WebAssembly memory cap in `createPrismaClient`, keep Node under the 4 GB address-space limit | cPanel app settings |
| `npm install` on the server | Everything prebuilt: API bundled with esbuild, web as Next.js standalone, no `node_modules` inside app roots | `scripts/cpanel/build-package.sh` |
| Seed with the public dev password | Seed uses `SEED_PASSWORD`; `setup-db --seed` only seeds an empty database | `prisma/seed.ts`, `setup-db.mjs` |
| Background jobs in an always-on process | Passenger stops idle apps: a cPanel cron job requests `/health` every minute | cPanel cron |

## Build the package (Linux x64 or WSL)

```bash
npm ci
WEB_URL=https://ubos.example.com API_URL=https://ubos-api.example.com bash scripts/cpanel/build-package.sh
```

`dist-cpanel/ubos-app.zip`: unzip in the cPanel home folder (not in a website folder). Copy `.env.example` to `.env`.

## On the server

1. cPanel → PostgreSQL Databases: a database, an owner user with all privileges, and two more users (app, platform)
   that are *not* added to the database. Passwords: letters and digits only (they go into URLs).
2. `.env` from `.env.example` (includes `PRISMA_DRIVER_ADAPTER=pg`).
3. Setup Node.js App, Node 22, mode Production, env `NODE_OPTIONS=--disable-wasm-trap-handler`:
   - API: root `ubos-app/apps/api`, startup `dist/main.js`, URL = API host. "Run JS script" → `setup-db` once
     (later updates: `migrate`). Never "Run NPM Install".
   - Web: root `ubos-app/web/apps/web`, startup `server.js`, URL = web host.
4. Cron, every minute: `curl -s -o /dev/null https://<api host>/health`.
5. Sign in with `SEED_PASSWORD`, change every starting password, close the demo organization `abc`.

## Updating

Build a new zip, delete `ubos-app/node_modules` and `ubos-app/web`, extract over the old folder (`.env` and
`storage/` are not in the zip), run `migrate` from the API app, restart both apps.

## Notes

- New migrations need nothing special: role names are swapped at apply time and the access policies are added to any
  new RLS table on the next run.
- Prisma client code is the same for both engines; only `new PrismaClient(...)` goes through `createPrismaClient()`.
- The cPanel package and a normal Docker/VPS install use the same database schema, so a later move to a VPS is a
  `pg_dump` / restore (drop the two extra policies or keep them; they are harmless with BYPASSRLS).
