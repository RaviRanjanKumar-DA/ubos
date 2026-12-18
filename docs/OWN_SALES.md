# Website visitors and UBOS sales in UBOS

## Website visitors (owner Dashboard)

Platform Console → Dashboard → **Website visitors** shows, for 7 / 30 / 90 / 365 days: visitors and page views per
day, people on the site right now, where visits came from (Google Ads, Search, Social media, other websites, Direct,
campaign names), devices, the most viewed pages and the funnel visitors → started sign-up → trial → paid.

- Nothing to set up: the website (home, features, pricing, industries, legal, sign-up, buy) sends each page view to
  `POST /public/track/site/hit` on the API. It works after the next deploy.
- Privacy: no cookie, no IP address or browser string stored. A visitor is a hash of address + browser with a random
  salt that is replaced every IST day (kept encrypted), so a person cannot be followed across days. Bots and browsers
  with Do Not Track / Global Privacy Control are not counted. Only page views from `WEB_ORIGIN` are accepted.
- Page views are kept 400 days (removed by the hourly billing run). Table `SiteHit` is platform-only (app role revoked).

## Run UBOS sales in UBOS

1. Platform Console → Organizations → **Onboard company**: e.g. organization "UBOS" (code `ubos`), business line
   "UBOS Sales", admin = you. (Skip if your company's organization already exists.)
2. Sign in to that organization once (`/login`, organization `ubos`) and, in Business lines → UBOS Sales → Fields,
   set **Lead ID** to email (website sign-ups do not always give a mobile number).
3. Platform Console → **Sales leads** → "Your own CRM for these leads": choose the organization and business line,
   Save, then press **Add older sign-ups to the CRM** once.

From then on everyone who asks for a sign-up code or starts a trial becomes a lead (source "website", with the
campaign they came from) in that business line: assignment rules, calls, WhatsApp, follow-ups, pipeline and reports
all work as for any customer. Asking again adds a "Repeat enquiry" remark instead of a second lead. The Sales leads
list keeps Paid / Trial status and shows **Open in CRM** on each linked lead. The chosen organization is marked as your
company: it is left out of sales figures and never expires.
