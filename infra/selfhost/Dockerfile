# UBOS self-hosted image (slice 7.7). Built on the customer's server by install.sh / update.sh, because the web app
# needs its public addresses at build time. One image runs three roles: setup (migrations), api and web.
# The full Debian image already has OpenSSL (Prisma) and CA certificates, so nothing is fetched with apt.
FROM node:22-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/database/package.json packages/database/
COPY packages/database/prisma packages/database/prisma
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/api apps/api
COPY apps/web apps/web
COPY scripts/build-extension.mjs scripts/
COPY apps/extension apps/extension
COPY infra/selfhost/setup.mjs infra/selfhost/setup.mjs
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_SITE_URL
ARG APP_VERSION=0.0.0
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w @ubos/shared && npm run build -w @ubos/database && npm run build -w @ubos/api && npm run build -w @ubos/web \
 && rm -rf apps/web/.next/cache

FROM node:22-bookworm
ARG APP_VERSION=0.0.0
ENV NODE_ENV=production APP_VERSION=$APP_VERSION NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /data/storage && chown node:node /data/storage
USER node
CMD ["node", "apps/api/dist/main.js"]
