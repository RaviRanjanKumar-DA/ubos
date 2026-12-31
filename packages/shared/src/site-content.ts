/** Website content. The features live in packages/shared/src/site-features.ts, as the Platform Console reads them too. Everything here exists in UBOS today; keep it that way when editing. */

export const HERO_CHIPS = [
  { label: 'Lead management', icon: 'leads', id: 'lead-management' },
  { label: 'Calling', icon: 'calls', id: 'calling' },
  { label: 'WhatsApp', icon: 'chat', id: 'whatsapp' },
  { label: 'Automation', icon: 'bolt', id: 'automation' },
  { label: 'Field sales', icon: 'pin', id: 'field' },
  { label: 'Invoices & GST', icon: 'receipt', id: 'quotes-invoices' },
  { label: 'Online store', icon: 'tag', id: 'online-store' },
  { label: 'Shop counter (POS)', icon: 'receipt', id: 'shop-counter' },
  { label: 'Books & balance sheet', icon: 'finance', id: 'books' },
  { label: 'Bulk messages', icon: 'megaphone', id: 'bulk-messages' },
  { label: 'HR & attendance', icon: 'hr', id: 'hr' },
  { label: 'Reports', icon: 'trend', id: 'reports' },
  { label: 'AI assistant', icon: 'ai', id: 'ai' },
  { label: 'Online courses', icon: 'play', id: 'courses' },
  { label: 'Your website', icon: 'share', id: 'website' },
  { label: 'Start a business', icon: 'flag', id: 'start-business' },
];

/** `uses` = works in UBOS today. `soon` = planned in an upcoming phase (listed in docs/roadmap/ROADMAP.md, Industry packs); shown with a Coming badge. `more` = listed under More in the menu. */
export interface Industry { slug: string; name: string; icon: string; headline: string; text: string; uses: { title: string; text: string }[]; soon?: string[]; more?: boolean }
export const INDUSTRIES: Industry[] = [
  { slug: 'real-estate', name: 'Real estate', icon: 'workspaces', headline: 'Never lose a property enquiry', text: 'Enquiries from portals, ads and site boards in one list, called within minutes, with site visits tracked in the field.', uses: [
    { title: 'Portal and ad leads', text: 'Leads from 99acres, MagicBricks, Housing and Facebook arrive automatically and are assigned by project or location.' },
    { title: 'Site visits', text: 'Check-in at the site with location, notes and a voice note; the next follow-up is set before leaving.' },
    { title: 'Bookings and payments', text: 'Quotes, booking amount through a Razorpay link and the agreement signed online.' },
    { title: 'Channel partner portal', text: 'Brokers register leads in their own portal and follow their commission.' } ], soon: ['Project and unit inventory with availability'] },
  { slug: 'education', name: 'Education and coaching', icon: 'form', headline: 'From enquiry to enrolment', text: 'Counsellors call every enquiry, run demo classes and workshops, and students get their class videos in the portal.', uses: [
    { title: 'Counselling calls', text: 'Calling campaigns with recordings and dispositions; missed calls come back as tasks.' },
    { title: 'Workshops and demo classes', text: 'Registration pages, paid tickets, reminders and QR check-in.' },
    { title: 'Online courses and tests', text: 'Chapters, lessons, quizzes and assignments in the student portal, with certificates anyone can check.' },
    { title: 'Batches and attendance', text: 'Class groups with a teacher, days and seats, and a month register for every student.' },
    { title: 'Fees and parents', text: 'Monthly fees billed with GST, and absent and fee messages to parents by email, SMS or WhatsApp.' },
    { title: 'Your own app and community', text: 'Students put the portal on their phone under your name, and talk to each other in a place you look after.' } ] },
  { slug: 'consultants', name: 'Consultants and advisors', icon: 'star', headline: 'Run every service line from one login', text: 'Separate business lines for each service with their own pipelines and teams, and one record per client across all of them.', uses: [
    { title: 'Business lines', text: 'Each service gets its own pipeline, fields and team; clients are matched across them.' },
    { title: 'Appointments', text: 'Booking links, reminders and follow-ups for every consultation.' },
    { title: 'Packages and renewals', text: 'Sell packages, track what each client has, and renew on time.' },
    { title: 'Projects and time', text: 'Tasks, budget hours and time logged by the team for each client.' } ], soon: ['Client document checklists'] },
  { slug: 'healthcare', name: 'Clinics and healthcare', icon: 'check', headline: 'Fill the appointment book', text: 'Patient enquiries from ads, calls and WhatsApp handled by one front desk, with reminders that cut no-shows.', uses: [
    { title: 'Front desk inbox', text: 'Calls and WhatsApp in one place with the patient\'s history.' },
    { title: 'Appointment reminders', text: 'Scheduled WhatsApp and SMS reminders before every visit.' },
    { title: 'Packages', text: 'Treatment packages with payment tracking and renewal reminders.' },
    { title: 'Google reviews', text: 'Ask every patient for a review after the visit, by email, WhatsApp link or QR code.' } ], soon: ['Doctor schedules and slot booking', 'Patient visit history and prescriptions'] },
  { slug: 'travel', name: 'Tours and travel', icon: 'share', headline: 'Quote faster, convert more trips', text: 'Trip enquiries captured from every channel, quotes sent on WhatsApp, payments collected by link.', uses: [
    { title: 'Enquiry capture', text: 'Website, ads and WhatsApp enquiries with destination and dates as custom fields.' },
    { title: 'Quotes and payments', text: 'Itinerary quotes and part-payments through Razorpay links.' },
    { title: 'Follow-ups', text: 'Sequences that follow up until the customer books.' } ], soon: ['Itinerary builder with day-wise plans', 'Supplier and hotel cost sheets'] },
  { slug: 'financial-services', name: 'Loans and financial services', icon: 'finance', headline: 'Track every file to disbursal', text: 'Leads from DSAs and ads, documents collected, and every application tracked through its stages.', uses: [
    { title: 'Lead sources', text: 'Leads from partners, ads and the API with source ROI.' },
    { title: 'Process stages', text: 'Processes with steps and approvals for each application.' },
    { title: 'Field verification', text: 'Field visits with location and notes for verification.' },
    { title: 'DSA and sub-agent commission', text: 'Partners register leads in their portal; commission is approved and marked paid by you.' } ], soon: ['Lender and bank-wise file tracking'] },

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
    { title: 'Agent reports', text: 'Calls, talk time and outcomes per agent and campaign.' },
    { title: 'Predictive dialer', text: 'The dialer rings customers and connects answered calls to the next free caller, through your own dialer provider.' },
    { title: 'Sticky callers', text: 'The same caller keeps the same customer, or whoever is free takes the next one.' } ],
    soon: ['Live call listening and whisper'] },
  { slug: 'digital-marketing', name: 'Digital marketing agencies', icon: 'megaphone', more: true, headline: 'Show clients the leads you bring', text: 'Leads from every campaign with source and UTM, cost per lead and source ROI.', uses: [
    { title: 'Source ROI', text: 'Ad spend against leads and sales for each source.' },
    { title: 'Landing pages and forms', text: 'Landing pages, hosted forms and Google Ads or Facebook lead forms that drop leads straight in.' },
    { title: 'A space per client', text: 'Each client can be its own business line with its own team.' },
    { title: 'Versions against each other', text: 'A/B tests for emails and landing pages, with a map of clicks.' } ],
    soon: ['Client report sharing links'] },
  { slug: 'recruitment', name: 'Recruitment and staffing', icon: 'hr', more: true, headline: 'Move candidates as fast as leads', text: 'Candidates handled as a pipeline with calls, WhatsApp and follow-ups.', uses: [
    { title: 'Candidate pipeline', text: 'Stages and custom fields shaped for candidates.' },
    { title: 'Bulk outreach', text: 'WhatsApp broadcasts and calling campaigns to candidate lists.' },
    { title: 'Job page and offers', text: 'Your own job page, interviews in the calendar and offer letters accepted online.' },
    { title: 'Your own team', text: 'HR, attendance and leave for your recruiters.' } ],
    soon: ['Details read out of a résumé', 'Posting to job portals'] },
  { slug: 'saas', name: 'SaaS companies', icon: 'code', more: true, headline: 'From trial sign-up to paid', text: 'Sign-ups arrive by API, are scored and followed up by sequences, and paid through Razorpay.', uses: [
    { title: 'API and webhooks', text: 'Send trial sign-ups in through the API; call your own systems from automations.' },
    { title: 'Scoring and sequences', text: 'Lead scoring and email follow-up sequences.' },
    { title: 'Help desk', text: 'Tickets, SLA targets and a knowledge base for customers.' },
    { title: 'Subscriptions', text: 'Memberships collected by themselves through Razorpay, each with its GST bill.' } ],
    soon: ['MRR reports', 'Product-usage signals on the lead'] },
  { slug: 'startups', name: 'Startups and small business', icon: 'bolt', more: true, headline: 'Start simple, grow without switching', text: 'Begin with leads and WhatsApp, and turn on invoicing, HR and automation as the team grows.', uses: [
    { title: 'Quick start', text: 'Import from Excel and start calling the same day.' },
    { title: 'Grows with you', text: 'Roles, teams and business lines when you need them.' },
    { title: 'One bill', text: 'Per-user pricing instead of separate tools.' },
    { title: 'Start from zero', text: 'Registration guide, filing dates, brand kit and your own website.' },
    { title: 'Books that fill themselves', text: 'Bills, payments and expenses become a ledger, profit and loss and a balance sheet.' } ] },
  { slug: 'insurance', name: 'Insurance', icon: 'lock', more: true, headline: 'Renew every policy on time', text: 'Leads, policies sold as packages with dates, and renewal reminders by WhatsApp and SMS.', uses: [
    { title: 'Policies as packages', text: 'What each customer holds, with start and end dates.' },
    { title: 'Renewal reminders', text: 'Automatic reminders before a policy ends.' },
    { title: 'Documents', text: 'Customer documents stored securely on the record.' },
    { title: 'Agent commission', text: 'Agents register leads in the partner portal and follow their commission.' } ],
    soon: ['Insurer-wise policy and premium fields'] },
  { slug: 'retail', name: 'Retail and D2C brands', icon: 'tag', more: true, headline: 'Sell at the counter, online and in the chat', text: 'One stock for your shop and your online store, with GST bills, customer chats and offers in the same place.', uses: [
    { title: 'Shop counter', text: 'Scan, take cash, UPI or card and print the bill, even when the internet is gone.' },
    { title: 'Online store', text: 'Your own shop with cart, delivery by PIN code, returns and refunds.' },
    { title: 'Batches and expiry', text: 'What expires first is sold first, with a warning before the date.' },
    { title: 'Shared inbox', text: 'WhatsApp, Instagram and Messenger chats handled by the team.' },
    { title: 'Broadcasts', text: 'Approved templates to segmented customer lists, opt-outs respected.' },
    { title: 'Loyalty points and coupons', text: 'Points on every payment, and coupons on your checkout pages.' } ],
    soon: ['Shopify and WooCommerce order sync', 'Abandoned-cart follow-up'] },
  { slug: 'manufacturing', name: 'Manufacturing and distribution', icon: 'tree', more: true, headline: 'Dealers, orders and field visits in one view', text: 'Dealer enquiries, quotes, field visits on beat plans and GST invoices.', uses: [
    { title: 'Beat plans', text: 'Field staff visit dealers on weekday beat plans with check-ins.' },
    { title: 'Quotes and GST invoices', text: 'Price lists, quotes and invoices with Tally sync.' },
    { title: 'Collections', text: 'Payment reminders for what dealers owe.' },
    { title: 'Stock and dispatch', text: 'Orders hold stock at each location and go out in parts with tracking.' },
    { title: 'Purchases and batches', text: 'Order from suppliers, take goods in by batch or serial number, and see what you still owe.' } ],
    soon: ['Dealer order booking app'] },
  { slug: 'hospitality', name: 'Hotels and hospitality', icon: 'star', more: true, headline: 'Answer every booking enquiry first', text: 'Enquiries from calls, WhatsApp and your website answered fast, with follow-ups and payment links.', uses: [
    { title: 'Enquiry inbox', text: 'Calls and WhatsApp with the guest\'s history.' },
    { title: 'Event bookings', text: 'Workshops and events with paid tickets and QR check-in.' },
    { title: 'Advance payments', text: 'Razorpay links for advances.' },
    { title: 'Guest feedback', text: 'A star rating and short questions after the stay, by email or WhatsApp link.' },
    { title: 'Google reviews', text: 'Ask happy guests for a review with one press or a QR code.' } ],
    soon: ['Room and banquet availability calendar'] },
];

export const FAQS = [
  { q: 'What does UBOS do?', a: 'UBOS brings your leads, calls, WhatsApp, quotes and GST invoices, shop counter, online store, books, online courses, website, field team, HR and reports into one system, with a separate space for each business line you run.' },
  { q: 'How do leads come in automatically?', a: 'Connect your website forms, Facebook and Instagram lead ads, property portals, WhatsApp and the website chat. Each enquiry becomes a lead, is checked for duplicates and is assigned by your rules.' },
  { q: 'Can I import my existing leads?', a: 'Yes. Upload an Excel or CSV file, match the columns once, and UBOS checks duplicates while importing.' },
  { q: 'How does calling work?', a: 'Use cloud calling through Exotel, Knowlarity or CallerDesk, or the UBOS Android app, which logs the calls made from the phone\'s SIM and uploads their recordings.' },
  { q: 'Will I get call recordings?', a: 'Yes. Recordings are stored encrypted and only people with permission can play them. How long they are kept depends on your plan.' },
  { q: 'Does it work on a mobile phone?', a: 'Yes. UBOS works in the phone\'s browser, including field check-ins with location, and the Android app adds SIM call logging.' },
  { q: 'Can I run more than one business in it?', a: 'Yes. Each business line gets its own pipelines, fields and team, while a customer stays one record across all of them.' },
  { q: 'I am only starting my business. Can UBOS help?', a: 'Yes. The registration guide shows what your business needs and when each filing is due, and you can make a logo, visiting card, letterhead and your own website inside UBOS.' },
  { q: 'Can I sell courses with UBOS?', a: 'Yes. Build courses with lessons, tests and certificates, run batches with attendance and fees, and sell them from a checkout page with coupons or payment in parts.' },
  { q: 'Can I run my shop and an online store with it?', a: 'Yes. Bill at the counter with a barcode scanner, sell from your own online store, and both use the same stock. Orders, payments and GST bills come together by themselves.' },
  { q: 'Does it do GST and accounts?', a: 'It makes GST invoices, credit notes and purchase entries, prepares the numbers for GSTR-1 and GSTR-3B, and keeps a ledger, profit and loss and balance sheet. You can also send everything to Tally or Zoho Books. Your accountant still files the return.' },
  { q: 'Can I message or call many people at once?', a: 'Yes. Send reminders, class messages and offers by WhatsApp, SMS or email to a list you choose, and let your team work through call lists. People who asked to stop are left out. WhatsApp and SMS need your own approved account, and their charges are paid to the provider.' },
  { q: 'Can my staff be hired, trained and paid through it?', a: 'Yes. There is a job page with interviews and offer letters, attendance and leave, training courses with tests, and payroll with payslips.' },
  { q: 'Is it available in Hindi?', a: 'Yes. Each person chooses English or Hindi for their own screens.' },
  { q: 'Is my data safe?', a: 'Every organization\'s data is kept apart, secrets and recordings are encrypted, sign-in supports two-factor authentication, and every change is in the audit log. Customers\' data protection requests can be handled inside UBOS.' },
  { q: 'How is UBOS priced?', a: 'Per user, paid monthly, every 3 months or yearly. The Pricing page shows the current plans and what you save by paying for longer.' },
];
