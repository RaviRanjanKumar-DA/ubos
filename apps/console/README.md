# apps/console — UBOS Platform Console

The Platform Owner's panel (organizations, licences, orders, invoices, plans, apps, self-hosted, settings, profile),
as its own Next.js app. Planned address: **https://admin.ubos.in** (port 3040 locally).

- UI: shadcn/ui components, the UBOS kit, lucide icons, the API client (axios) and TanStack Query hooks, all from
  the shared package `@ubos/ui` (packages/ui), the same ones the website uses.
- Talks only to the platform API (`/platform/v1/*`) with the httpOnly platform session cookie. The API must list this
  address in `WEB_ORIGIN` (comma separated, the website first) so the browser may call it.
- Every page sends `X-Robots-Tag: noindex`, `X-Frame-Options: DENY` and a framing-blocking CSP (next.config.mjs).
- Imports inside this app are relative (no `@/` alias), because the website still shows the same screens under
  `/console` until the new address is live (apps/web/app/console). Once the web build has `NEXT_PUBLIC_ADMIN_URL`,
  the website forwards `/console/*` here.

```
yarn dev:console          # http://localhost:3040 (API on :4000, website on :3030)
yarn workspace @ubos/console run build
```

Environment (build time): `NEXT_PUBLIC_API_URL` (API address), `NEXT_PUBLIC_SITE_URL` (website address, for
organization sign-in and printable invoices).
