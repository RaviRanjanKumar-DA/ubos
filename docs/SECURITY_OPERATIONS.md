# Security operations (slice 6.9)

How the people who run a UBOS server keep it safe: changing the encryption key, backups and restore tests,
where data lives, and what to do when something goes wrong. Organization admins see the same topics in
**Security centre** and **Compliance (ISO 27001)** inside UBOS.

## Changing the encryption key

Secrets (2FA seeds, connector tokens, webhook secrets, PAN and bank details) and stored files are encrypted with
AES-256-GCM using `ENCRYPTION_KEY`. Change it once a year, when someone who knew it leaves, or after any
suspected leak.

1. **First time only:** add `LOOKUP_HASH_KEY=<the current ENCRYPTION_KEY>`. Lookup hashes (PAN search,
   unsubscribe and click links already sent in emails, one-time codes) keep using it, so they never break.
   Never change or remove `LOOKUP_HASH_KEY` afterwards.
2. Add the current key to `ENCRYPTION_KEYS_OLD` (comma separated if there are several).
3. Set a new `ENCRYPTION_KEY`: `openssl rand -hex 32`.
4. Restart the API (cPanel: Setup Node.js App → Restart). The API refuses to start if step 1 was skipped.
5. Platform Console → Signup and billing → **Encryption key** → *Re-encrypt with the current key*. It runs in
   the background and reports how many values and files moved.
6. When it shows **0 values still on an old key** and 0 unreadable, remove the old key from
   `ENCRYPTION_KEYS_OLD` and restart again. Keep a copy of the old key offline until the next backup cycle,
   because older backups are still encrypted with it.

`yarn verify:keys` tests the whole cycle on a development machine.

## Backups and restore drills

- Database: daily `pg_dump` (cPanel → Backup, or JetBackup if the host offers it), kept 30 days, plus one copy
  off the server (download it, or the host's remote backup).
- Files: the `storage` folder next to the API (encrypted at rest; a backup without the key is unreadable, so keep
  the key in a separate safe place, never next to the backup).
- Every quarter, restore the latest backup to a scratch database and check a few records, then record it in
  **Compliance → Restore drills** with how long it took. The Security centre turns red after 100 days without one.

## Where data lives

Set `DATA_REGION` in the API `.env` to a plain description, for example
`India (data centre of <host>, <city>)`. It is shown to organization admins in the Security centre, for their
customers' questionnaires. Personal data of Indian customers should stay in India unless the DPDP rules for a
transfer are met.

## Incidents

- Anyone in an organization reports a concern from **My Security → Report a security concern**; the people with
  *compliance.manage* are notified at once.
- CERT-In (direction of 28 April 2022): reportable cyber incidents within **6 hours** of noticing them
  (incident@cert-in.org.in), and logs kept for **180 days**.
- DPDP Act: a personal data breach is reported to the Data Protection Board and to the people affected; the
  register counts 72 hours for the detailed report.
- Close an incident only with its root cause; UBOS keeps a timeline of every step.
- For a suspected break-in into one organization: Platform Console → Security → Organizations → **Sign everyone out**, then
  reset the passwords concerned.
