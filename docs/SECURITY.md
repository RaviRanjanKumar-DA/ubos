# UBOS security

How UBOS defends itself, layer by layer — and, honestly, what it can and cannot promise.

> **No software is "unhackable."** Anyone who claims a system can never be broken, by any person, tool or future AI, is wrong. What good security buys is *defense in depth*: many independent layers, so that getting through one does not get an attacker in, every attempt is slow and noisy, and damage is contained. That is the goal here. Staying secure is also ongoing work — dependencies, reviews and penetration testing, not a one-time task.

## Layers

### 1. Network / transport
- **HTTPS everywhere** in production (set `COOKIE_SECURE=true`; the API then also sends HSTS, `max-age` 1 year).
- **CORS allowlist** — only `WEB_ORIGIN`(s) may call the API with credentials. `ALLOW_LAN_ORIGINS` is for local testing only, never a hosted server.
- **`TRUST_PROXY`** must be set behind a reverse proxy/CDN so the real client IP drives the IP allowlist and rate limits.

### 2. HTTP response headers (defense in depth)
- **API** (every response): `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-site`, `Cross-Origin-Opener-Policy`, `Permissions-Policy`, a strict `Content-Security-Policy` (`default-src 'none'`), HSTS in production, and `Cache-Control: no-store` on `/api/v1` JSON. `X-Powered-By` is removed.
- **Web** (`next.config.mjs`): `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production on all routes; **frame-deny** on `/app`, `/login`, `/console`, `/print` (clickjacking); **same-origin framing** on the marketing and sign-up pages. Public forms (`/f`, `/e`, `/lp`, `/sign`, `/portal`, `/b`, `/g`, `/chat`) stay embeddable on purpose.
- **Content-Security-Policy** (web + console, production builds; `packages/ui/csp.mjs`): scripts and data connections only to the site itself, the API (`NEXT_PUBLIC_API_URL`) and Cloudflare Turnstile; `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `upgrade-insecure-requests`; images, media and frames over https only. `'unsafe-inline'` scripts stay because statically built Next.js pages carry inline scripts (a nonce would make every page server-rendered). The marketing pages alone also allow Google Tag Manager and Analytics (`packages/ui/google-tag.mjs`); links from them to sign-in, sign-up and buy are full page loads, so the tag never stays running there. Violations are reported to `POST /public/csp-report` on the API and logged as `[CSP] CSP blocked …` (20 a minute per IP, page address without its query string). Emergency switch: repository variable `CPANEL_CSP=off`, then redeploy.

### 2b. Spam and flood protection (toolkit 14, 17)
- **Public forms, sign-up and portal sign-in** (`common/bot-guard.ts`, web `components/HumanCheck.tsx`): a hidden box bots fill, a minimum fill time (`FORM_MIN_FILL_MS`, 1.5 s) and, when `TURNSTILE_SECRET_KEY` (API) and `CPANEL_TURNSTILE_SITE_KEY` (web build) are set, a free Cloudflare Turnstile check. Bots get a normal-looking answer and nothing is saved or sent. Lead forms accept posts without a token (customers' own website forms), but a sent token must be valid. Per-IP limits on every endpoint stay as before.
- **Inside the app** (`auth.guard.ts`, `http/app.ts`): per person `USER_REQ_PER_MIN` (600) requests and `USER_WRITES_PER_MIN` (120) changes a minute; an address collecting `API_REFUSED_PER_MIN` (300) 401/404 answers in a minute is turned away until the minute ends (skipped when `TRUST_PROXY` is missing, so one scanner can't lock out everyone behind the proxy). `yarn verify:spam` covers all of it.
### 2c. Security alerts (toolkit 16)
- `common/security-alerts.ts` reads new audit-log rows every 15 s (`SECURITY_ALERT_POLL_MS`) and emails, one email per person per round, plus an in-app notification for organization users:
  - **the person**: sign-in from a new device (`auth.new_device` / `platform.new_device`), password changed or reset, 2FA on/off, account locked, a copied refresh token used;
  - **the organization's admins** (Organization Admin role): role and field-access changes, user roles changed, users added, password resets/unlocks, security settings, API keys, webhooks, MCP access, user and data exports;
  - **platform owners/admins** (+ `OWNER_ALERT_EMAIL`): Platform Console changes (gateways, settings, plans, prices, offers, licences, re-encryption, subscriptions, suspensions).
- New device = a browser without this person's device-id cookie (`ubos_did`, random, httpOnly, 400 days; its hash is on `Session.deviceHash`). Phone apps keep no cookies, so for them the kind of device (e.g. "UBOS app on Android") decides. The first ever sign-in sends nothing. Sandboxes send nothing. `SECURITY_ALERTS=off` turns it off. `yarn verify:alerts` covers it.
- **The phone app opens the website without a second sign-in** (`POST /mobile/v1/web-session`, `Authorization: Device …`). One session per paired phone (`Session.deviceHash` = hash of `phone:<device id>`), renewed on each call, listed in My Security as a UBOS app. Role, licence, allowed networks, forced password change and 2FA set-up apply as on the website. It ends when the phone is unpaired, replaced or logged out. Signing it out in My Security, or a new password, holds: the app must be logged in again. The organization's idle time does not sign the app out, because a paired phone stays signed in; unpair a lost phone at once. `yarn verify:mobilecrm` covers it.
- **The phone app gets only what the role opens.** The sync sends leads, follow-ups, stages and templates only for business lines with `crm.lead.view`; number look-ups and call statistics are closed without it; the menu, Home cards (`GET /mobile/v1/home`), search and notifications use the same permission checks as the website. When permissions change, the next sync says so and the phone deletes what it had stored. `yarn verify:mobilecrm` checks accounts, operations, sales and admin against each other.

### 3. Tenant isolation
- Two database roles: **`ubos_app`** has PostgreSQL **row-level security** on — every tenant query runs inside `withTenant()`, which sets `app.tenant_id`, so one organization can never read another's rows even if application code has a bug. **`ubos_platform`** (Platform Console only) bypasses RLS and is never reachable from tenant routes.
- The tenant is resolved per request (subdomain, verified custom domain, or `X-Tenant`); suspended/expired tenants are blocked (expired still allows Billing so they can pay).
- A session **access token is bound to its organization** (`tid`); a token from one org is rejected against another.

### 4. Authentication
- Passwords hashed with **bcrypt (cost 12)**. Sign-in by email / username / mobile.
- **Account lockout**: 5 wrong attempts (configurable) locks the account for 15 minutes; every attempt is audited.
- **Per-IP throttle** on sign-in, email-code request/verify and 2FA verify, and on the Platform Console login — blunts credential spraying across many accounts from one public address (`AUTH_IP_PER_MIN`). Private/LAN clients are exempt **only with `APP_ENV=development`**; on a server every address is throttled.
- **Email-code sign-in**: 6-digit code, hashed at rest, 10-minute expiry, max 5 guesses, max 3 codes / 15 min; responses are identical whether or not the account exists (no user enumeration).
- **2FA (TOTP)**: secrets encrypted at rest; an organization can require it for chosen roles, enforced on every request until set up. A code that has signed someone in cannot be used again.
- **Microsoft sign-in** accepts an email only from personal Microsoft accounts or when Microsoft confirms the domain (`xms_edov` claim) — work directories can otherwise put any address on a user.
- **OAuth** (Google / Microsoft) with PKCE; redirects go only to the fixed web origin.

### 5. Sessions
- Short-lived access tokens (15 min) in **httpOnly, SameSite=Lax, Secure** cookies; **rotating refresh tokens** stored hashed.
- **Refresh-token reuse detection**: presenting an already-rotated token (outside a 30-second grace window) revokes the whole session as suspected theft.
- Idle timeout (per organization) and a 30-day absolute lifetime. Logout, remote logout and password change revoke sessions **immediately**, not at token expiry.

### 6. Authorization
- **Anti-escalation**: nobody can grant, or act on the account of (edit, change roles, reset password, unlock), someone who has more access than they do; only an Organization Admin can manage another admin.
- Role-based permissions with **data scopes** (OWN / TEAM / DEPARTMENT / BRANCH / WORKSPACE / ORGANIZATION), resolved per workspace, with explicit deny support.
- **Plan entitlement** checks (a feature not in the plan is refused) and per-workspace access checks on every request.

### 7. Input, injection and output
- **SQL**: Prisma everywhere; the few raw queries are parameterised tagged templates or advisory locks — no string-built SQL.
- **Validation**: request bodies parsed with Zod; no mass assignment.
- **XSS**: React escapes by default; the only `dangerouslySetInnerHTML` uses are a static theme-boot script and server-generated QR SVG — never user input.
- **CSRF**: cookie-based unsafe requests must carry the `X-UBOS-CSRF` header (which other sites cannot add under CORS) on top of SameSite cookies.

### 8. Outbound requests (SSRF)
- User/admin-supplied URLs (API-call automations, outgoing webhooks, SMS / calling / WhatsApp / Razorpay bases, recordings, Tally, Google Sheets) go through `publicFetch()` / `assertPublicUrl()` (`common/ssrf.ts`): scheme restricted to http(s), DNS resolved, and **private, loopback, link-local, CGNAT, cloud-metadata, reserved and IPv4-mapped IPv6 addresses refused** unless `APP_ENV=development`; redirects are followed manually with every hop re-checked. Outgoing webhooks are **HMAC-signed**.
- Links people type that end up in a page (form thank-you redirect, privacy notice) must be http(s) — never `javascript:`.

### 9. Secrets & data at rest
- Integration credentials, TOTP secrets and uploaded files (recordings, documents, videos) are **AES-256-GCM encrypted** with `ENCRYPTION_KEY` before they touch the database or disk. Sensitive identifiers (e.g. PAN) are stored as keyed hashes.
- Secrets live in environment variables, never in the repo. Storage keys are validated against path traversal.

### 10. Abuse limits & audit
- A **global per-IP flood ceiling** (`API_FLOOD_PER_MIN`) plus stricter per-endpoint limits on every public intake (forms, chat, booking, events, signing, IVR, device pairing).
- An **append-only audit log** records sign-ins, failures, lockouts, token-reuse revocations and data changes, with actor, IP and workspace.

## Still required at go-live (operational — not code)
These are the owner's responsibility and cannot be shipped in the app itself:
1. **HTTPS + `COOKIE_SECURE=true` + `TRUST_PROXY`** on the hosted server.
2. **Strong unique secrets** for `JWT_ACCESS_SECRET`, `JWT_PLATFORM_SECRET`, `ENCRYPTION_KEY`; rotate on any suspicion; keep `ENCRYPTION_KEY` backed up (losing it makes encrypted data unreadable). Without `APP_ENV=development` the API refuses to start with short or placeholder secrets.
   **Do not set `APP_ENV=development` on the server**, and set `TRUST_PROXY` to the number of proxies in front of the API (not `true`).
3. **Database**: least-privilege roles (already split), encrypted backups, restricted network access.
4. **Dependencies**: run `yarn npm audit` regularly and keep packages patched.
5. **A real VAPT / penetration test** before commercial launch (already on the Phase 4 roadmap), and again periodically.
6. **Monitoring & alerting** on the audit log (repeated lockouts, token-reuse revocations, 429 spikes).
7. For multiple API instances, back the in-memory rate limiter with **Redis**.

## Known limitations (honest list)
- The rate limiter and flood guard are **in-memory**, i.e. per API instance — fine for one instance, needs Redis when scaled out.
- `assertPublicUrl()` resolves DNS then fetches, so a determined attacker could attempt **DNS rebinding** (TOCTOU); mitigated by the private-range block and `redirect: 'manual'`, but a pinned-IP fetch would be stronger.
- Private/LAN clients are exempt from IP throttles by design (trusted local network); a hostile device **inside** the LAN is not throttled.
- No WAF or bot/CAPTCHA layer yet; the public intake limits are the first line against automated abuse.
