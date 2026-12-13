# Setting up "Continue with Google" and "Continue with Microsoft"

Both are **free**. You need to do this once for the whole UBOS platform (not per customer).
Until it is done, these buttons stay hidden and everything else works (password, username, mobile, email code, 2FA).

> UBOS only lets people sign in this way if an admin has already added them as a user with the same email.
> Nobody can create an account by signing in with Google or Microsoft.

## Google (Gmail and Google Workspace accounts)

1. Open https://console.cloud.google.com/ and create a project, e.g. "UBOS".
2. **APIs & Services → OAuth consent screen**: choose *External*, fill in the app name (UBOS), support email and developer email. Scopes: `openid`, `email`, `profile`. While testing, add your own Gmail under *Test users*.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: *Web application*
   - Authorized redirect URI: `http://localhost:4000/oauth/google/callback`
4. Copy the **Client ID** and **Client secret** into `C:\Users\ravi\UBOS\.env`:
   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```
5. Restart the API. "Continue with Google" now appears on the login page.

## Microsoft (Outlook.com, Hotmail, Office 365 / Microsoft 365 accounts)

1. Open https://entra.microsoft.com/ (sign in with any Microsoft account), then go to **Applications → App registrations → New registration**.
   - Name: UBOS
   - Supported account types: *Accounts in any organizational directory and personal Microsoft accounts*
   - Redirect URI: platform *Web*, `http://localhost:4000/oauth/microsoft/callback`
2. In the new app, open **Certificates & secrets → New client secret**, then copy the secret **Value**.
3. Copy the **Application (client) ID** from *Overview*, and put both into `.env`:
   ```
   MICROSOFT_CLIENT_ID=...
   MICROSOFT_CLIENT_SECRET=...
   ```
4. **Token configuration → Add optional claim → ID → `xms_edov`** (tick "Turn on the Microsoft Graph email permission" if asked). Work and school accounts sign in only when Microsoft confirms their email domain is verified for their organization; without this claim only personal Microsoft accounts (Outlook.com, Hotmail) can sign in. This stops someone from typing your email into their own Microsoft directory and signing in as you.
5. Restart the API. "Continue with Microsoft" now appears.

## Email code

Works out of the box locally. Codes go to the local mailbox at http://localhost:8025 (Mailpit), and no real email is sent.
At go-live, set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` to a real mail service.

## Code by WhatsApp or SMS (phone app and web)

People sign in with the mobile number saved on their UBOS profile and a 6-digit code (10 minutes, 3 codes per 15 minutes).

1. Connect **Integrations → WhatsApp Cloud API** and/or **Integrations → SMS (DLT)**.
2. Templates that carry the code:
   - WhatsApp: an approved template of category **Authentication** in WhatsApp Manager (Meta adds the copy-code button). Its name and language go in Security Policy (default `ubos_login_code`, `en`).
   - SMS: in Outreach → Templates, a DLT-registered template with one `{#var#}` for the code, e.g. `{#var#} is your UBOS sign-in code. Do not share it.`
3. **Settings → Security Policy**: tick *One-time code sent on WhatsApp* and/or *One-time code sent by SMS* (pick the SMS template), save.

The website and the phone app then offer the code by WhatsApp and/or SMS (`/api/v1/auth/whatsapp-code/*`, `/api/v1/auth/sms-code/*`).
If a code cannot be sent, the person sees the usual "code sent" reply (so numbers cannot be probed) and the failure is in
the audit log (`auth.whatsapp_code_failed` / `auth.sms_code_failed`). After an admin changes someone's mobile number, codes
to the new number start after 24 hours.

## Google in the phone app

Uses the same Google client and redirect URI as the website: no extra set-up. The app opens
`/oauth/google/start?tenant=<org>&app=<challenge>` in the browser; after Google, the browser returns to the app
(`ubos://login`) with a one-time token that only the app that started the sign-in can redeem (`POST /mobile/v1/pair/app`
with its secret). No browser session is created.

## At go-live

Add the production redirect URIs, e.g. `https://api.yourdomain.com/oauth/google/callback`, publish the Google consent screen, and set `API_PUBLIC_URL`, `WEB_ORIGIN` and `COOKIE_SECURE=true`.

## Public website and the login address

The web app serves the public website (home, Features, Pricing, Industries, Legal) and the app. To put sign-in on its own sub-domain, set both of these on the web server:

- `SITE_HOST`: the website address, e.g. `ubos.in` (on this PC: `ubos.localhost:3030`)
- `APP_HOST`: the app address, e.g. `app.ubos.in` (on this PC: `app.ubos.localhost:3030`)

Then `/login`, `/app`, `/console` and `/signup` on the website address go to the app address, and the website pages on the app address go back to the website. `/` on the app address opens the login page. Public links (`/f`, `/e`, `/lp`, `/sign`, `/portal`, `/b`, `/g`, `/chat`, `/legal`) work on both. If either variable is missing, or the page is opened by another address (localhost, a LAN IP), everything works as before. On this PC `*.localhost` names need no set-up; the API accepts them when `ALLOW_LAN_ORIGINS=true`.

Other website settings (all optional):
- `NEXT_PUBLIC_DEMO_FORM_URL`: where "Request a demo" goes, e.g. a UBOS hosted form `/f/mycompany/demo`. Default: the trial sign-up page.
- `NEXT_PUBLIC_LEGAL_NAME`, `NEXT_PUBLIC_LEGAL_ADDRESS`, `NEXT_PUBLIC_LEGAL_EMAIL`, `NEXT_PUBLIC_GRIEVANCE_OFFICER`, `NEXT_PUBLIC_LEGAL_CITY`: company details printed in the Terms, Privacy Policy and Refund policy. Until name and email are set, the legal pages show a draft notice. Have a lawyer review the text before launch.

Prices on the Pricing page come from the licences and services set in the Platform Console (public endpoint `GET /public/v1/signup/pricing`).


## Sign in with a WhatsApp code

Uses the organization's own WhatsApp Business number (Apps → WhatsApp must be connected first).

1. In WhatsApp Manager, create a message template of category **Authentication**, name `ubos_login_code`
   (or your own name), with the "Copy code" button, and wait for Meta to approve it.
2. Security Policy → Sign-in methods → tick **One-time code sent on WhatsApp**, check the template name and
   language, Save.
3. On the sign-in page people choose "Send me a code on WhatsApp" and enter the mobile number on their UBOS
   account.

Safety: codes last 10 minutes, work once and allow 5 tries; at most 3 codes per number per 15 minutes; the reply
never says whether a number belongs to someone; after an admin changes a person's mobile, WhatsApp codes for it
wait 24 hours; people with two-factor sign-in still need their authenticator. Meta charges for authentication
messages per conversation.
