# UBOS self-hosted (on-premise)

Slice 7.7. UBOS can run on a customer's own server. The customer's data never leaves that server: the licence is
checked offline, and the only outgoing call is an optional daily "is there a newer version" check that sends nothing
but the version number.

## For the UBOS owner (ubos.in)

1. **Platform Console → Self-hosted**: press **Create signing key** once. The private key is stored encrypted
   (ENCRYPTION_KEY); never create a second one, or licences already issued stop matching.
2. **Issue a licence** for the customer: name, organizations allowed, active users allowed, end date (up to 5 years).
   The console shows the three `.env` lines (`SELF_HOSTED`, `LICENCE_PUBLIC_KEY`, `UBOS_LICENCE`) to send them.
3. **Build the package**: GitHub → Actions → "Self-hosted package" → Run workflow (it also runs on every push to
   main). Download the `ubos-selfhost-<version>` artifact and send the `.tar.gz` (and its `.sha256`) to the customer.
   Locally: `bash scripts/build-selfhost-package.sh` writes it to `dist-selfhost/`.
4. Renewal or more users: issue a new licence; the customer replaces `UBOS_LICENCE` in `/opt/ubos/.env` and runs
   `ubos.sh start`. "Revoke" only marks a licence in your list: a licence works offline until its end date.

Versions are `YYYY.MMDD.HHMM` from the commit time (scripts/release-version.sh). ubos.in reports its version at
`https://api.ubos.in/public/selfhost/latest`; a self-hosted console shows "update available" when that is newer.

## For the customer's IT person

Needs: Linux server with 4 GB memory or more (the build needs it), Docker with the compose plugin, ports 80 and 443
open, and two DNS names on the same parent domain pointing at the server, e.g. `crm.acme.in` and `api.crm.acme.in`.

```
tar xzf ubos-selfhost-<version>.tar.gz && cd ubos-<version>
sudo ./infra/selfhost/ubos.sh install
```

The installer asks for the two addresses, an email for certificate notices, the Platform Owner email and the licence,
makes every secret (database passwords, JWT secrets, ENCRYPTION_KEY) with `openssl rand`, writes them to
`/opt/ubos/.env` (mode 600), builds the image and starts it. It prints the Platform Owner's first password once:
sign in at `https://<web address>/console`, change it, turn on two-step sign-in and create the first organization.

**Keep a copy of `/opt/ubos/.env`**: without ENCRYPTION_KEY, 2FA secrets and integration keys cannot be read.

| Command (`/opt/ubos/current/infra/selfhost/ubos.sh …`) | What it does |
| --- | --- |
| `update <package.tar.gz>` | Builds the new version, backs up, switches, runs migrations. If it does not come up healthy it switches back and restores the backup taken just before. |
| `backup` | Database (pg_dump) + uploaded files + .env copy into `/opt/ubos/backups/<time>-<version>/`. Put it in cron, e.g. `0 2 * * * /opt/ubos/current/infra/selfhost/ubos.sh backup`, and copy backups off the server. |
| `restore <folder>` | Puts a backup back (app stopped meanwhile). |
| `status`, `logs [api\|web\|setup\|postgres\|caddy]`, `stop`, `start` | Day to day. |

## What runs

Docker Compose project `ubos` (`infra/selfhost/docker-compose.yml`): PostgreSQL 16 (roles `ubos_app` with
row-level security and `ubos_platform`, created by `init-roles.sh`), `setup` (migrations every start; the clean
first-data seed only while there is no Platform Owner), `api`, `web` and Caddy (HTTPS from Let's Encrypt, the only
service with open ports). The API trusts only Caddy's fixed address for the visitor IP.

## Licence rules

- Signed with Ed25519 by the UBOS owner; the install checks it with `LICENCE_PUBLIC_KEY`.
- Limits: active users across all organizations (sandboxes not counted) and organizations. Adding a user or
  organization beyond them is refused with a clear message; everything else keeps working.
- After the end date there are 14 days of grace; then new users and organizations are refused until a new licence
  is added. Existing data and users keep working.
- A self-hosted server can never issue licences.
