# UBOS against the CRM market

> Updated 22 Nov 2026: every open row now points to a slice in `docs/PHASE5.md` (phases 5 to 7).
> Updated 24 Nov 2026: checked against a list of 25 CRMs (see "Market check, 25 CRMs" at the end); new gaps added as slices 5.13 to 5.17, 6.10 to 6.12 and 7.6 to 7.8.

Checked 9 Nov 2026 against the public feature and pricing pages of eight CRMs. India comes first because that is where UBOS sells.

**CRMs:** T TeleCRM · L LeadSquared · Z Zoho CRM · F Freshsales · H HubSpot · S Salesforce · P Pipedrive · M monday CRM

**Limits of this check.** A letter means the feature was advertised on the pages read. A missing letter does not prove the CRM lacks it. LeadSquared's features address returned only its homepage, and Zoho's page does not cover calling, messaging, mobile or integrations, so those two are under-counted. No CRM has every feature, and these eight are not the whole market, so review this list once a year.

**Status:** Built = working in UBOS today · Part = some of it works · Planned = already on the road map · Gap = new, added by this check.
**Priority for India:** Must · Should · Later.

## Lead capture

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Web forms | F H S | Built | Must | — |
| Website / custom API capture | T | Built | Must | — |
| Excel / CSV import | T | Built | Must | — |
| IndiaMART, Justdial | T | Built | Must | — |
| Google Ads, Google Forms, Sheets | T | Built | Must | — |
| Facebook / Instagram Lead Ads | T | Built (needs Meta app review) | Must | 2.8 |
| Property and other portals (99acres, MagicBricks, Housing, Sulekha) | T | Built (webhook; portal must push) | Must | 2.9 |
| Leads from WhatsApp messages | T | Built | Must | — |
| Website chat and lead bot | F H | Built | Should | 2.10 |
| Landing page builder | F H | Built | Should | 5.6 |
| Lead enrichment (fill company / profile data) | Z F M | Gap | Later | 6.4 |
| Website visitor tracking | P | Gap | Later | 6.4 |
| Duplicate detection and merge | F S P | Built | Must | — |

## Sales pipeline

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Multiple pipelines, custom stages | T Z F H S P M | Built | Must | — |
| Kanban board | F | Built | Must | — |
| Custom fields, conditional required fields | T Z F | Built | Must | — |
| Stuck / ageing deal flags | F M | Built | Must | — |
| Transfer between departments or business lines | T | Built | Must | 2.9 |
| Territory management and routing | Z F S | Built | Should | 2.9 |
| Sales goals | F H P | Built | Must | — |
| Forecasting (weighted, commit, best case) | T Z F H S P M | Built | Should | 5.13 |
| Guided process per stage | Z H | Built | Should | — |
| Deal splits between sellers | H S | Part | Later | Phase 3 |
| Partner / dealer portal and channel sales | L Z S | Gap | Later | 6.3 |
| Meeting booking links | H S | Built | Should | 2.8 |

## Calling

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Click-to-call, call log | T F H P | Built | Must | — |
| Call recording | T F H P | Built | Must | — |
| Missed and hourly call reports | T | Built | Must | — |
| Auto / power dialer | T H | Built | Must | 2.6 |
| Coaching comments on recordings | H | Built | Should | 2.6 |
| SIM calling from an Android app | T P | Built (checked on an emulator) | Must | 2.2 |
| IVR | H | Built | Should | 5.9 |
| Voicemail drop | H | Built | Later | 5.9 |
| Call transcription and summary | H S P M | Built (summary; transcript from provider) | Should | 5.10 |
| AI voice agent that qualifies leads | L M | Gap | Later | 7.2 |
| Call sentiment | L | Built | Later | 5.10 |

## Messaging

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| WhatsApp Cloud API, shared inbox | T F P | Built | Must | — |
| WhatsApp templates and broadcasts | T | Built | Must | — |
| WhatsApp chatbot and button flows | T | Built | Must | 2.10 |
| Scheduled messages | T | Built for one lead; broadcasts not yet | Must | 2.10 |
| SMS with DLT, delivery reports | T F | Built | Must | — |
| Email through company SMTP, opt-outs | T H S | Built | Must | — |
| Gmail / Outlook sync and tracking | F H S P M | Built (needs Google and Microsoft setup) | Should | 2.8 |
| Instagram / Messenger inbox | H | Built (needs Meta app review) | Should | 5.8 |

## Automation

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Rules (when, if, then) | T Z F H S P M | Built | Must | — |
| Automatic assignment | T L F S | Built | Must | — |
| Follow-up sequences that stop on reply | T Z F H S | Built | Must | — |
| Approvals | H S | Built | Should | — |
| Visual flow builder | Z F H S M | Built | Should | 3.9 |
| Lead scoring by rules | F H S | Built (fields; not yet calls or email opens) | Must | 2.9 |
| Webhooks and open API | F P | Built | Must | — |

## Marketing

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Marketing lists and segments | F | Built | Should | 5.3 |
| Email campaigns with a visual builder | F H S P M | Built | Should | 5.6 |
| Attribution and source ROI | F | Built (manual/CSV spend; ad-account sync later) | Should | 5.7 |
| A/B tests, heatmaps | F | Gap | Later | 7.1 |
| Workshops and events (registration, paid tickets, QR check-in, reminders, class videos) | — | Built | Should | 5.11 |

## Quotes and payments

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Products, price lists | F S | Built | Must | — |
| Quotes | Z H S M | Built | Must | — |
| Payment tracking and pending alerts | T | Built | Must | — |
| Payment links (Razorpay and others) | H | Built for Razorpay; others later | Must | 3.2 |
| Invoices, GST | M | Built | Must | 3.1 |
| Contracts and e-signature | S P | Built (OTP e-sign; Aadhaar eSign later) | Should | 5.5 |
| Multi-currency | F | Gap | Later | 6.5 |

## Support

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Tickets with SLA | L S | Built | Must | 2.7 |
| Knowledge base (internal) | L S | Built | Should | 2.7 |
| Customer-facing help pages and portal | L S | Gap | Later | 6.6 |
| SLA business hours and holidays | S | Gap | Later | 6.6 |
| Customer portal | L Z | Built | Should | 5.4 |

## Reports

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Custom dashboards, shared by role | T Z F H S P M | Built | Must | — |
| Leaderboards | T | Built | Must | — |
| Agent productivity reports | T | Built | Must | — |
| Win / loss analysis | F | Built | Must | — |
| Scheduled report emails | — | Built | Should | — |
| Reports written from a typed question | Z P | Gap | Later | 5.10 |

## AI

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Win probability, deal scoring | L Z F H S | Built | Should | 5.10 |
| Next best action | L Z H S | Built | Should | 5.10 |
| AI email and message writing | Z F H S P M | Built | Should | 5.10 |
| Meeting notes | H M | Gap | Later | 5.10 |
| Connect to Claude / ChatGPT | H S | Planned | Should | 6.8 |
| AI agents that act on the CRM | Z H S M | Gap | Later | 7.2 |

## Mobile

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Android app with follow-ups and push | T L H P M | Part: follow-ups built, push not yet | Must | 2.2 |
| Offline mode | F S P M | Part: calls and outcomes queue offline | Must | 2.2 |
| Field check-in, nearby customers, voice notes, beat plans, route tracking | L F P | Built | Should | 5.12 |
| iPhone app | L H P M | Gap | Later | 7.5 |

## Admin and security

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Roles, field permissions | T L F S P | Built | Must | — |
| Audit trail | L F P | Built | Must | — |
| SSO and two-factor sign-in | P | Built | Must | — |
| DPDP readiness (consent, access and erase requests) | L | Built | Must | 5.1 |
| Security certification (ISO 27001, CERT-In audit) | L M | Planned | Must | 6.9 |
| Custom modules / objects | Z F H | Gap | Should | 6.1 |
| Multi-language screens (Hindi first) | F H | Gap | Should | 6.2 |
| Test copy of an organization (sandbox) | S | Gap | Later | 7.3 |

## Integrations

| Feature | Seen in | UBOS | Priority | Goes in |
|---|---|---|---|---|
| Zapier, Make, n8n, Pabbly | — | Built | Must | — |
| Shopify, WooCommerce, WordPress | L | Built | Should | — |
| App marketplace | F H S P M | Gap | Later | 7.4 |
| Slack, Microsoft Teams | F H S P M | Gap | Later | 6.7 |
| Tally, Zoho Books | — | Built | Must | 5.2 |

## What this changes

Two new slices in Phase 2, both from the Must list:

- **2.9 Lead routing and scoring:** property and other portals, transfer between business lines, territory rules, lead scoring by rules.
- **2.10 Chatbot and live chat:** WhatsApp chatbot and button flows, scheduled messages, website chat, Instagram and Messenger inbox.

The other gaps are placed in the phase shown in each table.

## Market check, 25 CRMs (24 Nov 2026)

Checked against the "best for / key features" list of 25 CRMs: Salesforce, Zoho CRM, HubSpot, Freshsales, LeadSquared, Pipedrive, monday, Microsoft Dynamics 365, Bigin, Attio, ActiveCampaign, Zendesk Sell, Close, Copper, ClickUp, Insightly, Capsule, Nimble, SugarCRM, Keap, Bitrix24, Oracle NetSuite, SAP Sales Cloud, Kylas, Folk. Most of their headline features are already in UBOS or on the plan; each headline feature is listed once.

| Feature (who advertises it) | UBOS | Goes in |
|---|---|---|
| Omnichannel WhatsApp, phone, email; WhatsApp/SMS drips (Zoho, LeadSquared, Kylas, Keap) | Built | - |
| Built-in telephony, click-to-call, power dialer, call coaching (Freshsales, Bigin, Zendesk, Close) | Built | - |
| Predictive (multi-line) dialer (Close) | Gap | 7.6 |
| IVR (Kylas) | Built | 5.9 |
| Lead capture, routing, auto assignment (LeadSquared, Kylas) | Built | - |
| Rule-based lead scoring (Freshsales, monday) | Built | - |
| Behaviour-based scoring from email opens and website visits (ActiveCampaign) | Part (opens/clicks trigger rules; website visits 6.4) | 5.6 / 6.4 |
| Visual pipelines, drag-and-drop stages, multi-pipeline (Pipedrive, Freshsales, Bigin, Capsule) | Built | - |
| Activity-based selling: every deal needs a next step (Pipedrive) | Built (no-follow-up filter, overdue, stuck) | - |
| Revenue forecasting: weighted, commit / best case, by person and month; AI forecast (Salesforce, Pipedrive, Sugar) | Built (AI part planned) | 5.13 (AI part 5.10) |
| Territory and quota management (SAP) | Built (territories, goals) | quotas 5.13 |
| Spreadsheet-style grid with inline editing (Folk, Attio, monday) | Gap | 5.14 |
| No-code boards and visual reporting widgets (monday) | Built (board view, dashboards) | - |
| Team chat, video calls (Bitrix24) | Gap | 5.15 |
| Two-way Google Calendar / Outlook calendar sync (Copper, Capsule, Dynamics) | Gap (email sync built; calendar only listed) | 5.16 |
| Pricing engine: volume / tier pricing, bundles, discount limits with approval, guided selling (SAP, NetSuite) | Part (price lists, quotes) | 5.17 |
| Meeting scheduler (HubSpot, Keap) | Built | - |
| Email tracking, trackable templates (HubSpot, Capsule) | Built (Gmail/Outlook); campaigns in 5.6 | 5.6 |
| Visual customer journey builder (ActiveCampaign) | Built (flow builder) | - |
| Predictive send time (ActiveCampaign) | Built | 5.6 |
| Invoicing, payment collection (Keap, NetSuite) | Built | - |
| Post-sale handoff, lead-to-project conversion (monday, Insightly) | Built (after-sale processes) | - |
| Projects with tasks and time tracking / timesheets (ClickUp, Insightly) | Gap | 6.12 |
| Client portal (ClickUp) | Built | 5.4 |
| Ticket-to-lead handoff (Zendesk Sell) | Gap (tickets link to leads; no "make a lead from this ticket") | 6.6 |
| Field force GPS tracking, mobile check-ins (LeadSquared) | Built (browser now; background tracking with the Android app) | 5.12 |
| Mobile-first app (Bigin, Zendesk) | Built (Android) | iPhone 7.5 |
| Spreadsheet migration, simple onboarding (Bigin, Kylas) | Built (import, setup guide) | - |
| Custom objects, relational data model (Attio, Insightly) | Planned | 6.1 |
| Contact enrichment, social profiles (Pipedrive, Attio, Nimble) | Planned | 6.4 |
| Browser extension: capture from LinkedIn, Gmail, WhatsApp Web (Folk, Nimble, Copper) | Gap | 6.10 |
| Order management and inventory visibility (NetSuite) | Gap | 6.11 |
| Partner relationship tools (NetSuite) | Planned | 6.3 |
| Outlook / Teams integration (Dynamics) | Planned | 5.16, 6.7 |
| ERP connectivity (Dynamics, SAP, NetSuite) | Part (Tally, Zoho Books, open API) | 7.4 |
| AI assistant, Copilot, AI workflow builder, autonomous agents (Salesforce, Zoho, Dynamics, Attio) | Planned | 5.10, 7.2 |
| AI-assisted bulk outreach (Folk) | Planned | 5.10 |
| App marketplace (Salesforce) | Planned | 7.4 |
| Enterprise governance (Dynamics) | Built (roles, audit, SSO, DPDP) | 6.9 |
| Cloud or on-premise hosting (Sugar) | Gap (data model ready: Tenant.deployment) | 7.7 |
| Time-aware customer journey analytics (Sugar) | Gap | 7.8 |
| Free tier / unlimited users pricing (HubSpot, Bitrix24, Kylas) | A pricing decision, not code (plans already support limits) | Platform Console |
| Docs and whiteboards (ClickUp) | Not planned (knowledge base covers documents) | - |
