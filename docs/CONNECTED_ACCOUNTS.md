# Connected accounts: setup

Booking links work with no outside account. Facebook, Gmail and Outlook each need an app registered with that company. Those apps are free to create, but Facebook, and Gmail for customers outside your own organization, need approval first.

UBOS must be reachable on a public https address before Facebook can deliver leads. On a laptop (`localhost`) only the test stand-in works.

## Facebook and Instagram Lead Ads

1. At developers.facebook.com create a **Business** app. Note the App ID and App Secret.
2. Add **Facebook Login for Business**. Valid redirect address: `https://<api address>/connect/facebook/callback`.
3. Add **Webhooks**, object **Page**, field **leadgen**. Callback: `https://<api address>/connect/meta/webhook`. Verify token: any long random text.
4. Set on the server: `META_APP_ID`, `META_APP_SECRET`, `META_VERIFY_TOKEN`.
5. Request **Advanced Access** through App Review for `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`, `pages_manage_ads` and `leads_retrieval`. Facebook also requires business verification and a public privacy policy page. Until this is approved, only people with a role on the app can connect.
6. In UBOS: **Connected accounts → Connect Facebook**, then choose a business line for each page.

Only new leads arrive. Earlier leads are not fetched.

## Posting to social media (slice 8.26)

**Facebook and Instagram** use the same Meta app and redirect address as above. Request Advanced Access also for `pages_manage_posts`, `instagram_basic` and `instagram_content_publish`. The Instagram account must be a professional account that is linked to the Facebook page. Until Meta approves, only people with a role in the app can connect.

**LinkedIn**

1. At linkedin.com/developers create an app and add the products **Sign In with LinkedIn using OpenID Connect** and **Share on LinkedIn**.
2. Redirect address: `https://<api address>/connect/linkedin/callback`.
3. Set `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`.
4. Company pages need LinkedIn's approval for the **Community Management API**. Only after that set `LINKEDIN_PAGES=true`.
5. LinkedIn ends each API version after about a year: set `LINKEDIN_VERSION` (like `202611`) to a newer one in time.

## Google reviews (slice 8.27)

Asking customers and AI replies need no Google connection. Reading and answering reviews inside UBOS does:

1. Use the same Google app as sign-in (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) with the redirect address `https://<api address>/connect/google/callback`.
2. Ask Google for access to the **Business Profile APIs** (form in the Business Profile API documentation, "Prerequisites"). Until it is approved the quota is 0 and UBOS shows "Google did not allow this".
3. Then enable in Google Cloud: My Business Account Management API, My Business Business Information API, and Google My Business API (v4, reviews).
4. Add the scope `https://www.googleapis.com/auth/business.manage` to the consent screen and have the app verified.

## Gmail

Reuses `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from sign-in (`docs/LOGIN_SETUP.md`).

1. In Google Cloud enable the **Gmail API**.
2. Add the redirect address `https://<api address>/connect/google/callback`.
3. Add the scopes `gmail.readonly` and `gmail.send` to the consent screen.

`gmail.readonly` is a Google *restricted* scope:

- **Your own Google Workspace:** set the app to Internal. No review is needed.
- **Consumer Gmail in testing mode:** up to 100 named test users, and they must reconnect every 7 days.
- **Selling to other companies:** Google requires app verification and an annual independent security assessment, which is a paid cost. Decide this before offering Gmail sync to customers.

## Outlook and Microsoft 365

Reuses `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`.

1. In the Azure app registration add the redirect address `https://<api address>/connect/microsoft/callback`.
2. Add delegated permissions `Mail.Read`, `Mail.Send` and `offline_access`.

## Google Calendar and Outlook calendar (slice 5.16)

Each person connects their own calendar on the Calendar & Tasks page. Reuses the same Google and Microsoft IDs.

- **Google:** enable the **Google Calendar API**, add the redirect address `https://<api address>/connect/gcal/callback` and the scope `calendar.events` to the consent screen. Google lists calendar scopes as *sensitive* (not restricted): your own Workspace can stay Internal; selling to other companies needs app verification but not the paid security assessment.
- **Microsoft:** add the redirect address `https://<api address>/connect/mscal/callback` and the delegated permission `Calendars.ReadWrite` (plus `offline_access`).

What it does, every 5 minutes (`CALENDAR_SYNC_MINUTES`) and on "Sync now":

- Meetings and calls assigned to the person, from a week back to two months ahead, are created or updated in their calendar. Plain to-do tasks go only if the person ticks that option. Task notes never leave UBOS; the event carries a link back.
- Moving or renaming the event in Google or Outlook moves the task in UBOS (lead timeline and audit log say so). Deleting the event cancels the task.
- Every other event blocks its time: shown as "Busy" (no title, no guests stored) on the UBOS calendar and skipped by the person's booking links. All-day events and events marked free do not block time.
- A cancelled or reassigned task is removed from the calendar. Disconnecting removes UBOS's own events and forgets the busy times; the tasks stay in UBOS.

## What the mailbox sync does

- Every 5 minutes (`MAIL_SYNC_MINUTES`) UBOS reads message headers from the last check. The first check goes back 14 days and reads up to 300 messages.
- A message is kept only when the other party is a customer the mailbox owner can already see. Other message bodies are never downloaded.
- Open tracking counts when the image loads. Some mail apps load images automatically or block them, so treat opens as approximate. Clicks are more reliable.
