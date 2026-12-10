/** Website content. Every feature listed here exists in UBOS today; keep it that way when editing. */

export interface Feature { id: string; title: string; text: string; points: string[] }
export interface FeatureGroup { title: string; features: Feature[] }

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    title: 'Capture and manage leads',
    features: [
      { id: 'lead-capture', title: 'Automatic lead capture', text: 'Leads from your website forms, Facebook and Instagram lead ads, property portals, WhatsApp, the website chat widget, Excel/CSV imports and the API arrive in one list.', points: ['Hosted and embeddable web forms', 'Facebook Lead Ads connection', 'Duplicate check by mobile or email', 'Source and UTM tracking on every enquiry'] },
      { id: 'lead-management', title: 'Lead management', text: 'Pipelines and stages per business line, custom fields, labels, lead status, saved views and smart lists, with the full journey of every lead on one page.', points: ['Kanban and list views', 'Custom fields and required fields', 'Lead team, transfer and bulk edit', 'Deleted leads kept and restorable'] },
      { id: 'distribution', title: 'Automatic lead distribution', text: 'Round-robin and rule-based assignment, lead scoring, and moving leads between business lines when a customer is interested in something else.', points: ['Assignment rules per business line', 'Lead scoring by rules', 'Cover for colleagues on leave', 'Cross-sell into another business line'] },
      { id: 'customers', title: 'One record per customer', text: 'A customer is matched across every business line, with merge and undo, documents, packages bought, and access dates for courses and services.', points: ['Customer IDs and merge with undo', 'Packages, renewals and access', 'Customer portal', 'Data protection (DPDP) requests'] },
    ],
  },
  {
    title: 'Talk to customers',
    features: [
      { id: 'calling', title: 'Calling with recordings', text: 'Click to call from the lead, cloud calling through Exotel, Knowlarity or CallerDesk, and SIM calling from the Android app with recordings synced from the phone.', points: ['Call recordings stored encrypted', 'Dispositions and call notes', 'Calling campaigns with a queue', 'Coaching comments on recordings'] },
      { id: 'ivr', title: 'IVR and call routing', text: 'Route incoming calls by menu, business line or the customer\'s owner; missed calls and voicemails become call-back tasks automatically.', points: ['Routing by owner or team', 'Missed call and voicemail tasks', 'Voicemail drop', 'Works with Exotel and Knowlarity'] },
      { id: 'whatsapp', title: 'WhatsApp CRM', text: 'Shared WhatsApp inbox on the official Cloud API, approved templates, broadcasts to lists, a chatbot and scheduled messages, with opt-out handled for you.', points: ['Team inbox with assignment', 'Templates and broadcasts', 'Chatbot and website chat', 'Instagram and Messenger in the same inbox'] },
      { id: 'messaging', title: 'SMS, email and campaigns', text: 'SMS (DLT templates) and email from the lead, email campaigns with open and click tracking, landing pages, and follow-up sequences.', points: ['DLT-ready SMS templates', 'Email campaigns and unsubscribe', 'Landing pages', 'Gmail and Outlook connection'] },
    ],
  },
  {
    title: 'Sell and get paid',
    features: [
      { id: 'quotes-invoices', title: 'Quotes, invoices and GST', text: 'Products and price lists, quotes, GST invoices, Razorpay payment links with receipts, and payment reminders for what is due.', points: ['GST invoices and credit notes', 'Razorpay payment links', 'Collections and reminders', 'Tally and Zoho Books sync'] },
      { id: 'contracts', title: 'Contracts and e-signature', text: 'Contract templates filled from the lead, sent for signing by email, signed on any phone, with every step recorded.', points: ['Templates with merge fields', 'Several signers', 'Signed PDF with audit trail', 'Trigger automations when signed'] },
      { id: 'forecast', title: 'Forecast and goals', text: 'Deal values and expected close dates roll up into a forecast per person and team, with goals, quotas and a leaderboard.', points: ['Forecast by category', 'Goals and quotas', 'Win chance per deal', 'Leaderboard'] },
      { id: 'events', title: 'Events, workshops and class videos', text: 'Registration pages for workshops and webinars with free or paid tickets, QR check-in at the door, reminders, and class videos for customers who bought a course.', points: ['Paid tickets with Razorpay', 'QR tickets and check-in', 'Reminder emails', 'Course videos in the customer portal'] },
    ],
  },
  {
    title: 'Run the team',
    features: [
      { id: 'field', title: 'Field sales', text: 'Duty on and off, check-in and check-out at customers with location, voice notes, nearby customers on a map, beat plans, routes travelled and a field report.', points: ['Location only while on duty', 'Check-in against the customer\'s place', 'Beat plans by weekday', 'Daily route and km'] },
      { id: 'automation', title: 'Workflows and automation', text: 'Rules and a drag-and-drop flow builder: when a lead arrives, changes stage, misses a follow-up or signs a contract, send messages, assign, create tasks or call your own API.', points: ['Drag-and-drop flow builder', 'Follow-up sequences', 'Scheduled reports by email', 'Webhooks and API templates'] },
      { id: 'hr', title: 'HR, attendance and leave', text: 'Employee records and documents, attendance with check-in location, leave with balances and approvals, all in the same login.', points: ['Attendance and corrections', 'Leave types and balances', 'Employee documents stored encrypted', 'Self-service for staff'] },
      { id: 'support', title: 'Help desk', text: 'Support tickets from calls, email, WhatsApp, walk-ins and the customer portal, with replies emailed to the customer, SLA targets, assignment and a knowledge base.', points: ['SLA targets and breach alerts', 'Ticket assignment', 'Knowledge base', 'Customer portal tickets'] },
    ],
  },
  {
    title: 'See what is working',
    features: [
      { id: 'reports', title: 'Reports and dashboards', text: 'Dashboards per role, a reports hub, source ROI with ad spend, calling and agent reports, and profit and loss from expenses and income.', points: ['Source ROI and cost per lead', 'Calling and agent reports', 'Profit and loss', 'CSV export'] },
      { id: 'ai', title: 'AI assistant', text: 'Call summaries and next steps, AI-written messages and replies, and a win chance for every deal.', points: ['Call summaries', 'Draft WhatsApp and email replies', 'Win chance', 'Your own AI key'] },
      { id: 'security', title: 'Security and control', text: 'Roles with data scope (own, team, business line, organization), two-factor sign-in, Google and Microsoft sign-in, and an audit log of every change.', points: ['Roles and data scopes', 'Two-factor authentication', 'Audit log', 'Separate business lines (workspaces)'] },
    ],
  },
];

export const HERO_CHIPS = [
  { label: 'Lead management', icon: 'leads', id: 'lead-management' },
  { label: 'Calling', icon: 'calls', id: 'calling' },
  { label: 'WhatsApp', icon: 'chat', id: 'whatsapp' },
  { label: 'Automation', icon: 'bolt', id: 'automation' },
  { label: 'Field sales', icon: 'pin', id: 'field' },
  { label: 'Invoices & GST', icon: 'receipt', id: 'quotes-invoices' },
  { label: 'HR & attendance', icon: 'hr', id: 'hr' },
  { label: 'Reports', icon: 'trend', id: 'reports' },
  { label: 'AI assistant', icon: 'ai', id: 'ai' },
];

/** `uses` = works in UBOS today. `soon` = planned in an upcoming phase (listed in docs/roadmap/ROADMAP.md, Industry packs); shown with a Coming badge. `more` = listed under More in the menu. */
export interface Industry { slug: string; name: string; icon: string; headline: string; text: string; uses: { title: string; text: string }[]; soon?: string[]; more?: boolean }
export const INDUSTRIES: Industry[] = [
  { slug: 'real-estate', name: 'Real estate', icon: 'workspaces', headline: 'Never lose a property enquiry', text: 'Enquiries from portals, ads and site boards in one list, called within minutes, with site visits tracked in the field.', uses: [
    { title: 'Portal and ad leads', text: 'Property portal and Facebook leads arrive automatically and are assigned by project or location.' },
    { title: 'Site visits', text: 'Check-in at the site with location, notes and a voice note; the next follow-up is set before leaving.' },
    { title: 'Bookings and payments', text: 'Quotes, booking amount through a Razorpay link and the agreement signed online.' } ], soon: ['Project and unit inventory with availability', 'Property portal connectors (99acres, MagicBricks, Housing)', 'Channel partner (broker) portal'] },
  { slug: 'education', name: 'Education and coaching', icon: 'form', headline: 'From enquiry to enrolment', text: 'Counsellors call every enquiry, run demo classes and workshops, and students get their class videos in the portal.', uses: [
    { title: 'Counselling calls', text: 'Calling campaigns with recordings and dispositions; missed calls come back as tasks.' },
    { title: 'Workshops and demo classes', text: 'Registration pages, paid tickets, reminders and QR check-in.' },
    { title: 'Courses and access', text: 'Course packages with access dates, renewal reminders and class videos.' } ], soon: ['Batches, timetable and student attendance', 'Fee instalments with automatic reminders', 'Parent updates on WhatsApp'] },
  { slug: 'consultants', name: 'Consultants and advisors', icon: 'star', headline: 'Run every service line from one login', text: 'Separate business lines for each service with their own pipelines and teams, and one record per client across all of them.', uses: [
    { title: 'Business lines', text: 'Each service gets its own pipeline, fields and team; clients are matched across them.' },
    { title: 'Appointments', text: 'Booking links, reminders and follow-ups for every consultation.' },
    { title: 'Packages and renewals', text: 'Sell packages, track what each client has, and renew on time.' } ], soon: ['Time tracking and billable hours', 'Client document checklists'] },
  { slug: 'healthcare', name: 'Clinics and healthcare', icon: 'check', headline: 'Fill the appointment book', text: 'Patient enquiries from ads, calls and WhatsApp handled by one front desk, with reminders that cut no-shows.', uses: [
    { title: 'Front desk inbox', text: 'Calls and WhatsApp in one place with the patient\'s history.' },
    { title: 'Appointment reminders', text: 'Scheduled WhatsApp and SMS reminders before every visit.' },
    { title: 'Packages', text: 'Treatment packages with payment tracking and renewal reminders.' } ], soon: ['Doctor schedules and slot booking', 'Patient visit history and prescriptions'] },
  { slug: 'travel', name: 'Tours and travel', icon: 'share', headline: 'Quote faster, convert more trips', text: 'Trip enquiries captured from every channel, quotes sent on WhatsApp, payments collected by link.', uses: [
    { title: 'Enquiry capture', text: 'Website, ads and WhatsApp enquiries with destination and dates as custom fields.' },
    { title: 'Quotes and payments', text: 'Itinerary quotes and part-payments through Razorpay links.' },
    { title: 'Follow-ups', text: 'Sequences that follow up until the customer books.' } ], soon: ['Itinerary builder with day-wise plans', 'Supplier and hotel cost sheets'] },
  { slug: 'financial-services', name: 'Loans and financial services', icon: 'finance', headline: 'Track every file to disbursal', text: 'Leads from DSAs and ads, documents collected, and every application tracked through its stages.', uses: [
    { title: 'Lead sources', text: 'Leads from partners, ads and the API with source ROI.' },
    { title: 'Process stages', text: 'Processes with steps and approvals for each application.' },
    { title: 'Field verification', text: 'Field visits with location and notes for verification.' } ], soon: ['Lender and bank-wise file tracking', 'DSA and sub-agent commission payouts'] },

  // ── More (menu) ──
  { slug: 'automobile', name: 'Automobile dealers', icon: 'flag', more: true, headline: 'Turn walk-ins and enquiries into deliveries', text: 'Showroom walk-ins, ad and website enquiries in one list, followed up by calls and WhatsApp until the booking.', uses: [
    { title: 'Every enquiry captured', text: 'Website, Facebook ads, walk-ins and calls become leads with model and budget as custom fields.' },
    { title: 'Follow-up discipline', text: 'Follow-up tasks, missed-call call-backs and WhatsApp templates so no buyer goes cold.' },
    { title: 'Booking amount', text: 'Quotes and booking payments through Razorpay links.' } ],
    soon: ['Test-drive booking calendar', 'Vehicle stock and variants', 'Service reminders after delivery'] },
  { slug: 'b2b', name: 'B2B sales', icon: 'workspaces', more: true, headline: 'Long deals, many people, one clear pipeline', text: 'Deals with values and close dates, quotes, contracts signed online and a forecast per team.', uses: [
    { title: 'Pipeline and forecast', text: 'Deal values, expected close dates, goals and a forecast by team.' },
    { title: 'Quotes and contracts', text: 'Price lists, quotes and contracts with e-signature.' },
    { title: 'Approvals', text: 'Discounts and special prices go through approval steps.' } ],
    soon: ['Company accounts with several contacts', 'Buying-committee roles on a deal'] },
  { slug: 'call-center', name: 'Call centres', icon: 'calls', more: true, headline: 'More connected calls per hour', text: 'Calling campaigns with a queue, dispositions, recordings and agent reports.', uses: [
    { title: 'Campaign queues', text: 'Agents get the next number automatically, with dispositions after each call.' },
    { title: 'Recordings and coaching', text: 'Every recording stored encrypted, with coaching comments from team leaders.' },
    { title: 'Agent reports', text: 'Calls, talk time and outcomes per agent and campaign.' } ],
    soon: ['Power and predictive dialler', 'Live call listening and whisper'] },
  { slug: 'digital-marketing', name: 'Digital marketing agencies', icon: 'megaphone', more: true, headline: 'Show clients the leads you bring', text: 'Leads from every campaign with source and UTM, cost per lead and source ROI.', uses: [
    { title: 'Source ROI', text: 'Ad spend against leads and sales for each source.' },
    { title: 'Landing pages and forms', text: 'Landing pages and hosted forms that drop leads straight in.' },
    { title: 'A space per client', text: 'Each client can be its own business line with its own team.' } ],
    soon: ['Client report sharing links', 'Google Ads lead form connection'] },
  { slug: 'recruitment', name: 'Recruitment and staffing', icon: 'hr', more: true, headline: 'Move candidates as fast as leads', text: 'Candidates handled as a pipeline with calls, WhatsApp and follow-ups.', uses: [
    { title: 'Candidate pipeline', text: 'Stages and custom fields shaped for candidates.' },
    { title: 'Bulk outreach', text: 'WhatsApp broadcasts and calling campaigns to candidate lists.' },
    { title: 'Your own team', text: 'HR, attendance and leave for your recruiters.' } ],
    soon: ['Job openings and applications', 'Résumé upload and parsing', 'Interview scheduling'] },
  { slug: 'saas', name: 'SaaS companies', icon: 'code', more: true, headline: 'From trial sign-up to paid', text: 'Sign-ups arrive by API, are scored and followed up by sequences, and paid through Razorpay.', uses: [
    { title: 'API and webhooks', text: 'Send trial sign-ups in through the API; call your own systems from automations.' },
    { title: 'Scoring and sequences', text: 'Lead scoring and email follow-up sequences.' },
    { title: 'Help desk', text: 'Tickets, SLA targets and a knowledge base for customers.' } ],
    soon: ['Subscription and MRR tracking', 'Product-usage signals on the lead'] },
  { slug: 'startups', name: 'Startups and small business', icon: 'bolt', more: true, headline: 'Start simple, grow without switching', text: 'Begin with leads and WhatsApp, and turn on invoicing, HR and automation as the team grows.', uses: [
    { title: 'Quick start', text: 'Import from Excel and start calling the same day.' },
    { title: 'Grows with you', text: 'Roles, teams and business lines when you need them.' },
    { title: 'One bill', text: 'Per-user pricing instead of separate tools.' } ] },
  { slug: 'insurance', name: 'Insurance', icon: 'lock', more: true, headline: 'Renew every policy on time', text: 'Leads, policies sold as packages with dates, and renewal reminders by WhatsApp and SMS.', uses: [
    { title: 'Policies as packages', text: 'What each customer holds, with start and end dates.' },
    { title: 'Renewal reminders', text: 'Automatic reminders before a policy ends.' },
    { title: 'Documents', text: 'Customer documents stored securely on the record.' } ],
    soon: ['Insurer-wise policy and premium fields', 'Agent commission tracking'] },
  { slug: 'retail', name: 'Retail and D2C brands', icon: 'tag', more: true, headline: 'Bring buyers back again', text: 'WhatsApp and Instagram enquiries in one inbox, broadcasts to your customer lists and payment links.', uses: [
    { title: 'Shared inbox', text: 'WhatsApp, Instagram and Messenger chats handled by the team.' },
    { title: 'Broadcasts', text: 'Approved templates to segmented customer lists, opt-outs respected.' },
    { title: 'Payment links', text: 'Razorpay links straight from the chat.' } ],
    soon: ['Shopify and WooCommerce order sync', 'Abandoned-cart follow-up'] },
  { slug: 'manufacturing', name: 'Manufacturing and distribution', icon: 'tree', more: true, headline: 'Dealers, orders and field visits in one view', text: 'Dealer enquiries, quotes, field visits on beat plans and GST invoices.', uses: [
    { title: 'Beat plans', text: 'Field staff visit dealers on weekday beat plans with check-ins.' },
    { title: 'Quotes and GST invoices', text: 'Price lists, quotes and invoices with Tally sync.' },
    { title: 'Collections', text: 'Payment reminders for what dealers owe.' } ],
    soon: ['Dealer order booking app', 'Stock and dispatch tracking'] },
  { slug: 'hospitality', name: 'Hotels and hospitality', icon: 'star', more: true, headline: 'Answer every booking enquiry first', text: 'Enquiries from calls, WhatsApp and your website answered fast, with follow-ups and payment links.', uses: [
    { title: 'Enquiry inbox', text: 'Calls and WhatsApp with the guest\'s history.' },
    { title: 'Event bookings', text: 'Workshops and events with paid tickets and QR check-in.' },
    { title: 'Advance payments', text: 'Razorpay links for advances.' } ],
    soon: ['Room and banquet availability calendar', 'Guest feedback after check-out'] },
];

export const FAQS = [
  { q: 'What does UBOS do?', a: 'UBOS brings your leads, calls, WhatsApp, quotes and invoices, field team, HR and reports into one system, with a separate space for each business line you run.' },
  { q: 'How do leads come in automatically?', a: 'Connect your website forms, Facebook and Instagram lead ads, property portals, WhatsApp and the website chat. Each enquiry becomes a lead, is checked for duplicates and is assigned by your rules.' },
  { q: 'Can I import my existing leads?', a: 'Yes. Upload an Excel or CSV file, match the columns once, and UBOS checks duplicates while importing.' },
  { q: 'How does calling work?', a: 'Use cloud calling through Exotel, Knowlarity or CallerDesk, or the UBOS Android app, which logs the calls made from the phone\'s SIM and uploads their recordings.' },
  { q: 'Will I get call recordings?', a: 'Yes. Recordings are stored encrypted and only people with permission can play them. How long they are kept depends on your plan.' },
  { q: 'Does it work on a mobile phone?', a: 'Yes. UBOS works in the phone\'s browser, including field check-ins with location, and the Android app adds SIM call logging.' },
  { q: 'Can I run more than one business in it?', a: 'Yes. Each business line gets its own pipelines, fields and team, while a customer stays one record across all of them.' },
  { q: 'Is my data safe?', a: 'Every organization\'s data is kept apart, secrets and recordings are encrypted, sign-in supports two-factor authentication, and every change is in the audit log. Customers\' data protection requests can be handled inside UBOS.' },
  { q: 'How is UBOS priced?', a: 'Per user per month, with a discount for yearly billing. See the Pricing page for the current plans.' },
];
