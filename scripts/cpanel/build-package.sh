#!/usr/bin/env bash
# Builds an upload-ready UBOS package for a cPanel "Setup Node.js App" host (no package install on the server, no superuser).
# Run on Linux x64 (or WSL) from the repo root after `yarn install`. See docs/DEPLOY_CPANEL.md.
#
#   WEB_URL=https://ubos.example.com API_URL=https://ubos-api.example.com bash scripts/cpanel/build-package.sh
#   (optional SITE_URL=https://... when the public website address differs from WEB_URL)
#   (optional ADMIN_URL=https://admin.example.com once the Platform Console runs as its own Node.js app: the website
#    then forwards /console there. Leave it unset until that app exists, so /console keeps working.)
#   (optional APP_URL=https://app.example.com and PAGES_URL=https://pages.example.com: the app and customers' public pages
#    on addresses of their own. Set them only after both open the website's Node.js app.)
#
# Output: dist-cpanel/ubos-app.zip with this layout (unzip it in the cPanel home folder, NOT in a website folder):
#   ubos-app/
#     .env.example        → copy to .env and fill in
#     setup-db.mjs        → migrations + access rules + first data (run from the API app: "Run JS script" → setup-db)
#     migrations/, seed.cjs
#     node_modules/       → Prisma client (with the CloudLinux engine) and pg, shared by the API
#     apps/api/           → Node.js App #1, startup file dist/main.js
#     web/apps/web/       → Node.js App #2, startup file server.js (Next.js standalone, its modules in web/node_modules)
#     admin/apps/console/ → Node.js App #3 (Platform Console), startup file server.js (optional, see ADMIN_URL)
set -euo pipefail

: "${WEB_URL:?set WEB_URL, e.g. https://ubos.cosmiccount.com}"
: "${API_URL:?set API_URL, e.g. https://ubos-api.cosmiccount.com}"
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT="$ROOT/dist-cpanel"
PKG="$OUT/ubos-app"
cd "$ROOT"

echo "== build"
yarn workspace @ubos/shared run build >/dev/null
# Shared hosting (CloudLinux) cannot start Prisma's native engine (thread limits), so this package uses the
# TypeScript engine + node-postgres: generate the client with engineType = "client" (restored at the end).
SCHEMA=packages/database/prisma/schema.prisma
CPANEL_SCHEMA=packages/database/prisma/schema.cpanel.prisma
sed 's/provider = "prisma-client-js"/provider = "prisma-client-js"\n  engineType = "client"/' "$SCHEMA" > "$CPANEL_SCHEMA"
trap 'rm -f "$ROOT/$CPANEL_SCHEMA"; (cd "$ROOT" && yarn workspace @ubos/database run generate >/dev/null)' EXIT
(cd packages/database && yarn prisma generate --schema prisma/schema.cpanel.prisma >/dev/null)
yarn workspace @ubos/database run build >/dev/null
yarn workspace @ubos/api run build >/dev/null
# NEXT_COMPRESS=off: LiteSpeed compresses responses with Brotli, so Next leaves them uncompressed.
# NEXT_PUBLIC_* values are fixed at build time: the site address feeds canonical links, sitemap.xml and robots.txt.
# DEMO_FORM_URL: where "Request a demo" goes (a UBOS web form, so each request is a lead in your own workspace).
# SITE_TRACKING_URL: your workspace's website tracking script (/app/tracking), so ubos.in visitors show up there.
# GTM_ID: Google Tag Manager container (GTM-XXXXXXX) for the marketing pages; empty = no Google tag.
# TURNSTILE_SITE_KEY: Cloudflare Turnstile site key (free) for the "I am human" check on public forms; empty = off.
NEXT_OUTPUT=standalone NEXT_COMPRESS=off NEXT_PUBLIC_API_URL="$API_URL" NEXT_PUBLIC_SITE_URL="${SITE_URL:-$WEB_URL}" NEXT_PUBLIC_ADMIN_URL="${ADMIN_URL:-}" \
  NEXT_PUBLIC_APP_URL="${APP_URL:-}" NEXT_PUBLIC_PAGES_URL="${PAGES_URL:-}" \
  NEXT_PUBLIC_DEMO_FORM_URL="${DEMO_FORM_URL:-}" NEXT_PUBLIC_SITE_TRACKING_URL="${SITE_TRACKING_URL:-}" NEXT_PUBLIC_GTM_ID="${GTM_ID:-}" \
  NEXT_PUBLIC_TURNSTILE_SITE_KEY="${TURNSTILE_SITE_KEY:-}" NEXT_TELEMETRY_DISABLED=1 yarn workspace @ubos/web run build >/dev/null
# Platform Console (admin): its own small Next.js server. Links to organization sign-in and invoices go to the website.
NEXT_OUTPUT=standalone NEXT_COMPRESS=off NEXT_PUBLIC_API_URL="$API_URL" NEXT_PUBLIC_SITE_URL="${SITE_URL:-$WEB_URL}" NEXT_TELEMETRY_DISABLED=1 \
  yarn workspace @ubos/console run build >/dev/null

rm -rf "$OUT" && mkdir -p "$PKG/apps/api/dist" "$PKG/node_modules"

echo "== api (one bundled file; Prisma stays outside because of its engine)"
node_modules/.bin/esbuild apps/api/dist/main.js --bundle --platform=node --target=node20 --format=cjs \
  --outfile="$PKG/apps/api/dist/main.js" --log-level=warning \
  --external:@prisma/client
cat > "$PKG/apps/api/package.json" <<'JSON'
{
  "name": "ubos-api",
  "private": true,
  "main": "dist/main.js",
  "scripts": {
    "setup-db": "node ../../setup-db.mjs --seed",
    "setup-clean": "node ../../setup-db.mjs --seed --clean",
    "migrate": "node ../../setup-db.mjs"
  }
}
JSON

echo "== database tools"
node_modules/.bin/esbuild packages/database/prisma/seed.ts --bundle --platform=node --target=node20 --format=cjs \
  --external:@prisma/client --outfile="$PKG/seed.cjs" --log-level=warning
cp scripts/cpanel/setup-db.mjs "$PKG/"
bash scripts/release-version.sh > "$PKG/VERSION"   # what /health and the self-hosted update check report
cp -r packages/database/prisma/migrations "$PKG/migrations"
# The same addresses for the API (links in mails, which browser addresses may call it).
node -e 'const [app, pages, admin] = process.argv.slice(1); console.log(JSON.stringify({ app, pages, admin }))' "${APP_URL:-}" "${PAGES_URL:-}" "${ADMIN_URL:-}" > "$PKG/addresses.json"
cp scripts/cpanel/env.cpanel.example "$PKG/.env.example"

echo "== node_modules: @prisma/client, .prisma (no native engine), pg, @prisma/adapter-pg"
mkdir -p "$PKG/node_modules/@prisma"
cp -r node_modules/@prisma/client "$PKG/node_modules/@prisma/client"
cp -r node_modules/.prisma "$PKG/node_modules/.prisma"
find "$PKG/node_modules/.prisma/client" -name 'libquery_engine-*' -delete
TMP=$(mktemp -d)
PRISMA_V=$(node -p "require('$ROOT/node_modules/@prisma/client/package.json').version")
# A throwaway Yarn project (same Yarn version and settings as the repo) that installs just these two packages.
node -e "const r=require('$ROOT/package.json');require('fs').writeFileSync('$TMP/package.json',JSON.stringify({name:'cpanel-pg',private:true,packageManager:r.packageManager,dependencies:{pg:'^8','@prisma/adapter-pg':'$PRISMA_V'}}))"
cp "$ROOT/.yarnrc.yml" "$TMP/.yarnrc.yml"
touch "$TMP/yarn.lock"
(cd "$TMP" && YARN_ENABLE_IMMUTABLE_INSTALLS=false yarn install --mode=skip-build >/dev/null)
# adapter-pg pulls its own @prisma/* helpers; never let it replace the generated client copied above
rm -rf "$TMP/node_modules/@prisma/client" "$TMP/node_modules/.prisma"
cp -rn "$TMP"/node_modules/. "$PKG/node_modules/"
rm -rf "$TMP"

echo "== web (Next.js standalone)"
cp -r apps/web/.next/standalone "$PKG/web"
mkdir -p "$PKG/web/apps/web/.next"
cp -r apps/web/.next/static "$PKG/web/apps/web/.next/static"
[ -d apps/web/public ] && cp -r apps/web/public "$PKG/web/apps/web/public"
# Next reads .env files from its own folder at runtime; the API URL is already built in.
rm -f "$PKG/web/apps/web/.env"*

echo "== admin (Platform Console, Next.js standalone)"
cp -r apps/console/.next/standalone "$PKG/admin"
mkdir -p "$PKG/admin/apps/console/.next"
cp -r apps/console/.next/static "$PKG/admin/apps/console/.next/static"
[ -d apps/console/public ] && cp -r apps/console/public "$PKG/admin/apps/console/public"
rm -f "$PKG/admin/apps/console/.env"*

echo "== zip"
(cd "$OUT" && zip -qr ubos-app.zip ubos-app)
ls -lh "$OUT/ubos-app.zip"
