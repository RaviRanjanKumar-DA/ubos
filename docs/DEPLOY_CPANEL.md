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
| Installing packages on the server | Everything prebuilt: API bundled with esbuild, web as Next.js standalone, no `node_modules` inside app roots | `scripts/cpanel/build-package.sh` |
| Seed with the public dev password | Seed uses `SEED_PASSWORD`; `setup-db --seed` only seeds an empty database | `prisma/seed.ts`, `setup-db.mjs` |
| Background jobs in an always-on process | Passenger stops idle apps: a cPanel cron job requests `/health` every minute | cPanel cron |

## Build the package (Linux x64 or WSL)

```bash
yarn install --immutable
WEB_URL=https://ubos.example.com API_URL=https://ubos-api.example.com bash scripts/cpanel/build-package.sh
```

`dist-cpanel/ubos-app.zip`: unzip in the cPanel home folder (not in a website folder). Copy `.env.example` to `.env`.

## On the server

1. cPanel → PostgreSQL Databases: a database, an owner user with all privileges, and two more users (app, platform)
   that are *not* added to the database. Passwords: letters and digits only (they go into URLs).
2. `.env` from `.env.example` (includes `PRISMA_DRIVER_ADAPTER=pg`).
3. Setup Node.js App, Node 22, mode Production, env `NODE_OPTIONS=--disable-wasm-trap-handler`:
   - API: root `ubos-app/apps/api`, startup `dist/main.js`, URL = API host. "Run JS script" → `setup-db` once
     (demo data included) or `setup-clean` (Platform Owner only, no demo organizations; set `SEED_OWNER_EMAIL`
     to sign in with your own address). Later updates: `migrate`. Never "Run NPM Install".
   - Web: root `ubos-app/web/apps/web`, startup `server.js`, URL = web host.
   - Platform Console (optional, see "Platform Console on its own address"): root `ubos-app/admin/apps/console`,
     startup `server.js`, URL = admin host.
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

## Automatic deploys from GitHub

`.github/workflows/deploy-cpanel.yml` runs on every push to `main`:

1. Builds the package (the server is too small to build) and commits it to the **`deploy`** branch, together with a
   `.cpanel.yml` made by `scripts/cpanel/make-cpanel-yml.sh`. The branch only moves forward, so cPanel can always pull.
2. If the `CPANEL_API_TOKEN` secret is set, calls the cPanel API (`VersionControl/update`, then
   `VersionControlDeployment/create`) so the server pulls `deploy` and runs `.cpanel.yml`:
   copy into `~/ubos-app` (never `.env`, `storage/`, logs), replace the web build (`.next`) as a whole,
   `setup-db.mjs` (migrations + access rules), stop both app processes (LiteSpeed starts them on the next request).
   Without the token the branch is still updated and a deploy is two clicks in cPanel → Git Version Control.

Setup, once:

- The workflow has the live server's values built in (`env:` at its top). For another server set repository
  **Variables** of the same names (`CPANEL_WEB_URL`, `CPANEL_API_URL`, `CPANEL_HOME`, `CPANEL_HOST`, `CPANEL_USER`).
  **Secret** for the automatic step: `CPANEL_API_TOKEN`.
- cPanel → Git Version Control → Create: clone `https://github.com/<owner>/<repo>.git` into
  `/home/<user>/repositories/ubos-deploy`, then Manage → check out branch `deploy`.
  Private repository: cPanel → SSH Access → generate a key, add its public key to GitHub → repo → Settings →
  Deploy keys (read-only), clone `git@github.com:<owner>/<repo>.git` instead.
- cPanel → Security → Manage API Tokens → Create (give it an expiry date) → paste into the GitHub secret.
  The token can do anything the cPanel account can: keep it only in GitHub secrets and revoke it if it leaks.

Rolling back: cPanel → Git Version Control → Manage → check out an older commit of `deploy` and deploy it, or revert on
`main`. Migrations only move forward, so roll back code only to builds that share the same database schema.

## Platform Console on its own address (admin)

The Platform Console is its own Next.js app (`apps/console`), shipped in the package as `ubos-app/admin`. Until it
runs as a Node app on the server, the website keeps showing the same console at `/console`, so nothing goes down.
To move it to e.g. `https://admin.ubos.in`, in this order:

1. DNS (Hostinger for ubos.in): an `A` record `admin` → the server IP (same as `api`). cPanel → Domains → Create `admin.ubos.in`
   (its own document root), then SSL/TLS Status → Run AutoSSL so it gets a certificate.
2. Setup Node.js App → Create: Node 22, Production, root `ubos-app/admin/apps/console`, URL `admin.ubos.in`,
   startup file `server.js`, env `NODE_OPTIONS=--disable-wasm-trap-handler`. Never "Run NPM Install".
3. Open `https://admin.ubos.in/login`: the sign-in page must show. When it does, GitHub → repository Variables →
   `CPANEL_ADMIN_URL=https://admin.ubos.in` and run the deploy once more. The API then accepts the address, and the website
   forwards `/console/*` to it. To go back, delete the variable and deploy again.

Sign-in cookies stay on the API address, so both addresses share one session. Printable invoices still open on the
website (`/print/ubos-invoice/...`). Every console page sends `noindex` and refuses to be framed.

## The app and customers' pages on their own addresses (app, pages)

What opens where: `docs/phase8/8.48-addresses.md`. Both are served by the website's Node app, so there is nothing new to start:

1. DNS: `A` records `app` and `pages` → the server IP (same as `api`).
2. cPanel → Domains → Create A New Domain: `app.ubos.in`, tick "Share document root" with `ubos.in`; the same for `pages.ubos.in`.
   Then SSL/TLS Status → Run AutoSSL.
3. Open `https://app.ubos.in/login` and `https://pages.ubos.in/login`: both must show the UBOS sign-in page without a warning.
4. GitHub → repository Variables → `CPANEL_APP_URL=https://app.ubos.in` and `CPANEL_PAGES_URL=https://pages.ubos.in`, then run
   the deploy. The package carries them to the API too (`addresses.json`); nothing changes in `.env`.

To go back, delete the variables and deploy again. The moves are temporary redirects, so browsers do not remember them.
With Cloudflare Turnstile, `ubos.in` in its host list covers the sub-domains.

## Website visitors and sign-ups as leads

- **Sign-ups:** nothing to set. Everyone who asks for a sign-up code on the website shows up in the Platform Console under
  **Sales leads** (did not finish / on trial / trial ended / paid), with their mobile if they gave it and where their
  first visit came from. Paid is worked out from confirmed licence payments.
- **"Request a demo" button:** create a web form in your own workspace (`/app/forms`), then set the repository
  variable `CPANEL_DEMO_FORM_URL` to its full link (e.g. `https://ubos.in/f/<your-org>/<form>`) and deploy. Each request
  becomes a lead in your workspace.
- **Visitor tracking on the website:** in your own workspace open `/app/tracking`, add a site with the domain `ubos.in`,
  and set the repository variable `CPANEL_SITE_TRACKING_URL` to its script address (or the whole snippet) and deploy.
  Visitors then show up there, and a demo-form lead keeps the pages that person viewed. Only a tracking script on your
  own API address is accepted.
- **Google Tag Manager:** container `GTM-5H3DXRV7` loads on the marketing pages (home, features, pricing, industries,
  legal) and on `/welcome`, where a sign-up or first purchase ends. It never loads on sign-in, sign-up, buy, the app, the console, portals or customers' public pages, and not for
  browsers that send Do Not Track. The repository variable `CPANEL_GTM_ID` changes the container (`off` removes it).
  The security policy allows Tag Manager, its Preview mode and Google Analytics 4. For other tags (Google Ads, Meta
  Pixel) add their addresses to `packages/ui/google-tag.mjs` first, or the browser blocks them.

## Customer domains (websites and landing pages)

A customer adds their domain under Website → Domain and puts the shown records in their DNS. When the records are right you
get an email, and the domain shows up in the Platform Console under **Customer domains**. Then, for each domain:

1. cPanel → Domains → Create A New Domain: type the domain and tick "Share document root" with the UBOS web address, so
   the same Node app answers. This also adds `www`.
2. SSL/TLS Status → tick the domain and its `www` → Run AutoSSL.

UBOS looks every ten minutes and switches the domain to live by itself; "Check now" does it at once. When a customer removes
a domain it is listed as "Take off the server": remove it in cPanel → Domains and press "Taken off".

- The A record shown to customers is the address of `WEB_ORIGIN`. Set `SITES_IP` in `~/ubos-app/.env` if that name does not
  lead straight to this server (for example behind Cloudflare), or if the server has more than one address (comma between them).
- The hosting plan must allow enough addon or alias domains.
- Try it first with one domain of your own.

## Moving to another domain or cPanel account

1. New account: database, three users, `.env`, both Node apps, cron, exactly as above, with the new paths
   (`STORAGE_DIR`, `CPANEL_HOME`) and URLs (`WEB_ORIGIN`, `API_PUBLIC_URL`, `NEXT_PUBLIC_API_URL`).
2. GitHub → repository Variables `CPANEL_WEB_URL`, `CPANEL_API_URL`, `CPANEL_HOME`, `CPANEL_USER`, and a new
   `CPANEL_API_TOKEN` from the new account. The web address is built into the package (API address, canonical links,
   sitemap), so run the workflow again after changing them.
3. Keeping data: copy it before the first `setup-db --seed` (data-only dump from the old database into the new one,
   after `setup-db` without `--seed` has created the tables), copy `storage/`, and keep the same `ENCRYPTION_KEY`
   (2FA secrets and integration keys are encrypted with it).
4. OAuth apps (Google, Microsoft, Zoho, Meta): add the new callback URLs (`<API>/oauth/google/callback`,
   `<API>/oauth/microsoft/callback`, `<API>/connect/zoho/callback`) before switching.

## If the site still shows the old version after a deploy

Seen on 16 Dec 2026 (account `ubos`). Check in this order:

1. **Node app will not start** ("Service Unavailable"): read `~/ubos-app/web/apps/web/stderr.log` (web) or
   `~/ubos-app/apps/api/stderr.log`. `--disable-wasm-trap- is not allowed in NODE_OPTIONS` means the `NODE_OPTIONS`
   variable in Setup Node.js App was cut short: set it to exactly `--disable-wasm-trap-handler`, Save, Restart.
2. **Old process still running**: `restart.txt` and even Stop/Start in Setup Node.js App can leave the old process up
   (the web shows as `next-server (v15.x)`, the API as `lsnode:/home/<user>/ubos-app/apps/api/`). cPanel has no
   Terminal here, so add a one-off cron (every minute, delete it after 2 minutes):
   `pkill -u <user> -f "[n]ext-server"; pkill -u <user> -f "[l]snode:/home/<user>/ubos-app/apps/api"`.
3. **Old pages from a new build**: if `.next/BUILD_ID` is new but pages still carry the old build id, replace the
   folder: `rm -rf ~/ubos-app/web/apps/web/.next && cp -a ~/repositories/ubos-deploy/web/apps/web/.next ~/ubos-app/web/apps/web/`
   and stop `next-server` as above. The deploy now does both on its own.
