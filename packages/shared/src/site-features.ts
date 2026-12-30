/**
 * What the public website (ubos.in) says UBOS can do. This list is the only place: the home page, the Features page,
 * the menus and the Platform Console (Website features) all read it.
 *
 * Adding a feature to UBOS? Add it here in the same pull request:
 *   1. Put it in the group it belongs to. `id` is its address on the website (/features#id) and never changes.
 *   2. `pages`: the pages of the app's menu it covers. site-features.test.ts fails while a menu page is in no feature.
 *   3. `added`: the day it was built. It is shown as New for NEW_DAYS and appears under "New in UBOS" on the home page.
 *   4. `waits`: only when it cannot be used by everyone yet. It then stays off the website until the owner switches it
 *      on in the Platform Console, which shows this text as the reason.
 * List only what works. Never promise what depends on someone else.
 */
export interface Feature { id: string; title: string; text: string; points: string[]; pages?: string[]; added?: string; waits?: string }
export interface FeatureGroup { id: string; title: string; features: Feature[] }

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    id: 'leads', title: 'Capture and manage leads',
    features: [
      { id: 'lead-capture', title: 'Automatic lead capture', text: 'Leads from your website forms, Facebook and Instagram lead ads, property portals, WhatsApp, the website chat widget, Excel/CSV imports and the API arrive in one list.', points: ['Hosted and embeddable web forms', 'Facebook Lead Ads connection', 'Duplicate check by mobile or email', 'Source and UTM tracking on every enquiry'], pages: ['/app/forms'] },
      { id: 'lead-management', title: 'Lead management', text: 'Pipelines and stages per business line, custom fields, labels, lead status, saved views and smart lists, with the full journey of every lead on one page.', points: ['Kanban and list views', 'Custom fields and required fields', 'Lead team, transfer and bulk edit', 'Deleted leads kept and restorable'], pages: ['/app/leads', '/app/lists', '/app/bulk'] },
      { id: 'distribution', title: 'Automatic lead distribution', text: 'Round-robin and rule-based assignment, lead scoring, and moving leads between business lines when a customer is interested in something else.', points: ['Assignment rules per business line', 'Lead scoring by rules', 'Cover for colleagues on leave', 'Cross-sell into another business line'], pages: ['/app/lead-rules'] },
      { id: 'customers', title: 'One record per customer', text: 'A customer is matched across every business line, with merge and undo, documents, packages bought, and access dates for courses and services.', points: ['Customer IDs and merge with undo', 'Packages, renewals and access', 'Customer portal', 'Data protection (DPDP) requests'], pages: ['/app/customers', '/app/access', '/app/portal', '/app/privacy'] },
      { id: 'own-app', title: 'Your own app for customers', text: 'Your customers put the portal on their phone under your name and logo, and get notifications for new bills, answers and your messages.', points: ['Your name, icon and colour', 'Installs from a link or QR code, without an app store', 'Messages to all customers or one business line', 'Works on Android and iPhone'], pages: ['/app/own-app'], added: '2026-12-29' },
      { id: 'spreadsheet', title: 'Spreadsheet view', text: 'Work on leads and customers the way you do in Excel: click a cell, type, move with the arrow keys, and copy a block in or out.', points: ['Edit in place', 'Copy to and from Excel', 'Pick lists for stage, status and owner'], pages: ['/app/grid'] },
      { id: 'browser-extension', title: 'Browser extension', text: 'A side panel for Chrome and Edge that shows whether the person on a LinkedIn profile, a Gmail email or WhatsApp Web is already in UBOS, with their stage and follow-ups.', points: ['Works on LinkedIn, Gmail and WhatsApp Web', 'Reads only while the panel is open', 'Shows only leads you may see'], pages: ['/app/extension'] },
    ],
  },
  {
    id: 'talk', title: 'Talk to customers',
    features: [
      { id: 'calling', title: 'Calling with recordings', text: 'Click to call from the lead, cloud calling through Exotel, Knowlarity or CallerDesk, and SIM calling from the Android app with recordings synced from the phone.', points: ['Call recordings stored encrypted', 'Dispositions and call notes', 'Coaching comments on recordings'], pages: ['/app/calls'] },
      { id: 'ivr', title: 'IVR and call routing', text: 'Route incoming calls by menu, business line or the customer\'s owner; missed calls and voicemails become call-back tasks automatically.', points: ['Routing by owner or team', 'Missed call and voicemail tasks', 'Voicemail drop', 'Works with Exotel and Knowlarity'], pages: ['/app/ivr'] },
      { id: 'whatsapp', title: 'WhatsApp CRM', text: 'Shared WhatsApp inbox on the official Cloud API, approved templates, broadcasts to lists, a chatbot and scheduled messages, with opt-out handled for you.', points: ['Team inbox with assignment', 'Templates and broadcasts', 'Chatbot and website chat', 'Instagram and Messenger in the same inbox'], pages: ['/app/inbox', '/app/chatbot'] },
      { id: 'whatsapp-shop', title: 'WhatsApp shop', text: 'Customers see your products inside WhatsApp, send their order from the chat and pay the bill there. UBOS turns the order into a sales order or a GST bill.', points: ['Your gallery as the WhatsApp catalogue', 'Order to bill in one press', 'Pay in the chat with UPI or card', 'Paid bills are marked by themselves'], pages: ['/app/whatsapp-shop'], added: '2026-12-24', waits: 'Try it once with a real WhatsApp catalogue and a Razorpay payment configuration first. It was only tested with a stand-in.' },
      { id: 'messaging', title: 'SMS, email and campaigns', text: 'SMS (DLT templates) and email from the lead, email campaigns with open and click tracking, landing pages, and follow-up sequences.', points: ['DLT-ready SMS templates', 'Email campaigns with A/B tests', 'Landing pages', 'Gmail and Outlook connection'], pages: ['/app/outreach', '/app/email-campaigns', '/app/landing-pages', '/app/connected'] },
      { id: 'social-posts', title: 'Social media post calendar', text: 'Plan posts for Instagram, Facebook and LinkedIn in one calendar. UBOS posts them at their time, or reminds you to post by hand.', points: ['One post for several networks', 'Checks what each network takes', 'Ideas and hashtags from AI', 'Tells you when a post did not go out'], pages: ['/app/social'], added: '2026-12-24', waits: 'Post once on a real Instagram, Facebook and LinkedIn account first. It was only tested with a stand-in.' },
      { id: 'bulk-calling', title: 'Bulk calling', text: 'Give your team a list of new or existing customers and work through it by hand or with automatic cloud calls. The same caller can keep the same customer, or whoever is free takes the next one.', points: ['New customers, buyers or a pasted list of numbers', 'Sticky callers, shared lists and temporary callers', 'Manual calls or the next cloud call by itself', 'People who said no to calls are left out'], pages: ['/app/campaigns'], added: '2026-12-31' },
      { id: 'ai-calling', title: 'AI calling', text: 'An AI caller answers your phone, solves the question from what you wrote down, and connects the customer to your team when a person is needed. It also rings a list of customers for you, for example with a class update.', points: ['Answers day and night, then hands over to the right person', 'Bulk calls with your message, and the customer can ask back', '16 natural voices, 12 Indian languages, 5 tones', 'Summary and transcript on the lead after every call'], pages: ['/app/ai-calling'], added: '2026-12-31', waits: 'Connect a real voice account and make a few calls first. It was only tested with a stand-in.' },
      { id: 'predictive-dialer', title: 'Predictive dialer', text: 'Callers press Start and wait. The dialer rings customers for them and connects each answered call to the caller who has waited longest, with the lead open on the screen.', points: ['Preview or predictive per campaign', 'Runs on your own dialer provider'], added: '2026-12-16' },
      { id: 'booking', title: 'Calendar and booking links', text: 'Customers pick a free time from your link, and meetings stay in step with Google Calendar or Outlook.', points: ['Booking links for calls and meetings', 'Two-way Google and Outlook calendar sync', 'Tasks and follow-ups in one calendar'], pages: ['/app/booking', '/app/calendar'] },
    ],
  },
  {
    id: 'sell', title: 'Sell and get paid',
    features: [
      { id: 'quotes-invoices', title: 'Quotes, invoices and GST', text: 'Products and price lists, quotes, GST invoices, Razorpay payment links with receipts, and payment reminders for what is due.', points: ['GST invoices with receipts', 'Razorpay payment links', 'Collections and reminders', 'Tally and Zoho Books sync'], pages: ['/app/products', '/app/invoices', '/app/collections', '/app/accounting', '/app/gallery'] },
      { id: 'checkout-pages', title: 'Checkout pages and coupons', text: 'Sell a product from one link. The buyer fills in the details, uses a coupon, pays through Razorpay and gets the GST bill and receipt.', points: ['Coupons with dates and limits', 'Payment in 2 to 12 parts, with reminders', 'A second offer on the same page', 'See who left without paying'], pages: ['/app/checkout'], added: '2026-12-24' },
      { id: 'online-store', title: 'Online store', text: 'Your own shop on the internet, on your own domain if you like: customers fill a cart and pay online or on delivery, and the order, the stock and the GST bill are done by themselves.', points: ['UPI, cards and cash on delivery', 'Sizes, photos, coupons and delivery by PIN code', 'Cancelling, returns and refunds'], pages: ['/app/store'], added: '2026-12-29' },
      { id: 'shop-counter', title: 'Shop counter (POS) with barcodes', text: 'Scan, take the money and print the GST bill on a thermal printer. When the internet goes, the counter carries on and sends the bills later.', points: ['Works without internet', 'Cash, UPI QR and card in one bill', 'Barcode labels from any printer', 'Drawer count at the end of the shift'], pages: ['/app/pos'], added: '2026-12-29' },
      { id: 'direct-bills', title: 'Bills without a lead', text: 'Make a GST bill straight away for a walk-in, a new or a known customer, and record the payment in the same step.', points: ['Walk-in sales without a name', 'Customer found by mobile number', 'Bill and payment in one step'], pages: ['/app/invoices'], added: '2026-12-24' },
      { id: 'books', title: 'Books, balance sheet and bank matching', text: 'Every bill, payment, expense, purchase and salary is entered on both sides by itself. See the balance sheet, profit and loss and ledger at any time, and match your bank statement.', points: ['No typing twice', 'Bank statement from Excel or CSV', 'Payment gateway fees and GST split off', 'Close the year, with a full history of changes'], pages: ['/app/books'], added: '2026-12-29' },
      { id: 'memberships', title: 'Memberships that collect by themselves', text: 'The customer approves once by UPI, card or bank mandate at Razorpay. Each payment is then collected on its date, billed with GST and extends their access.', points: ['Weekly to yearly plans', 'A public page to join', 'Customers can cancel in their portal', 'Uses Razorpay Subscriptions on your own account'], pages: ['/app/memberships'], added: '2026-12-24' },
      { id: 'credit-notes', title: 'Credit and debit notes', text: 'Correct an issued invoice the right way: by pieces or by amount, with or without GST, and never more than is left on the line.', points: ['Own number series per financial year', 'GST goes back in the same share', 'Included in the Tally export'], added: '2026-12-24' },
      { id: 'purchases', title: 'Purchases and suppliers', text: 'Order from suppliers, enter their bills with GST, bring the goods into stock and see whom you still have to pay.', points: ['Purchase orders by email', 'Goods into stock in parts', 'Payments and what is due per supplier', 'Goods sent back'], pages: ['/app/purchases'], added: '2026-12-24' },
      { id: 'gst-returns', title: 'GST return reports', text: 'The numbers for GSTR-1 and GSTR-3B, made from your bills, credit notes and purchases, with a list of what still has to be corrected.', points: ['Table by table, as on the return', 'CSV and JSON files for your accountant', 'Filed months are kept as filed'], pages: ['/app/gst-returns'], added: '2026-12-24' },
      { id: 'einvoice', title: 'E-invoices and e-way bills', text: 'UBOS makes the file for the free government portals, and brings the number and QR code back onto the bill.', points: ['Many bills in one file', 'QR code on the printed bill', 'Reminders before the last day'], pages: ['/app/tax-docs'], added: '2026-12-24', waits: 'Upload one file on the real e-invoice and e-way bill portals first. It was only checked against their published format.' },
      { id: 'loyalty', title: 'Loyalty points', text: 'Customers earn points on what they pay and use them on a later invoice. You decide the rate, the value and when points expire.', points: ['Points per ₹100 paid', 'A limit per invoice', 'Off until you switch it on'], pages: ['/app/loyalty'], added: '2026-12-24' },
      { id: 'affiliates', title: 'Affiliate links', text: 'Customers and partners share your events, forms and pages with their own link and earn a commission on what is sold through it.', points: ['Join from the customer portal', 'Commission waits for your approval', 'You choose which pages can be shared'], added: '2026-12-24' },
      { id: 'partners', title: 'Partner and dealer portal', text: 'Partners, dealers and referral partners sign in to their own portal, register leads and follow their commission.', points: ['Commission by percentage or per won lead', 'Sign-in by emailed code', 'Approved and paid steps'], pages: ['/app/partners'] },
      { id: 'orders-stock', title: 'Sales orders and stock', text: 'Turn a quote into an order, hold the stock, dispatch in parts with tracking, and see what is left at every location.', points: ['Orders cannot oversell your stock', 'Dispatch notes with tracking', 'Stock per location'], pages: ['/app/orders', '/app/inventory'] },
      { id: 'batches-expiry', title: 'Batches, serial numbers and expiry dates', text: 'Know which batch lies where and what ends soon. What expires first is sent first, and expired goods are never dispatched.', points: ['Batch or one serial number per piece', 'A warning before the expiry date', 'Which customer got which number'], added: '2026-12-24' },
      { id: 'courier', title: 'Courier booking and tracking', text: 'Compare courier prices on the order, book the parcel, print the label and follow it until it arrives, with your own Shiprocket account.', points: ['Cheapest and fastest marked', 'Cash on delivery', 'Tracking link by email', 'A message when a delivery fails'], pages: ['/app/shipments'], added: '2026-12-24', waits: 'Book one real parcel with a Shiprocket account first. It was only tested with a stand-in.' },
      { id: 'contracts', title: 'Contracts and e-signature', text: 'Contract templates filled from the lead, sent for signing by email, signed on any phone, with every step recorded.', points: ['Templates with merge fields', 'Several signers', 'Signed PDF with audit trail', 'Trigger automations when signed'], pages: ['/app/contracts'] },
      { id: 'forecast', title: 'Forecast and goals', text: 'Deal values and expected close dates roll up into a forecast per person and team, with goals, quotas and a leaderboard.', points: ['Forecast by category', 'Goals and quotas', 'Win chance per deal', 'Leaderboard'], pages: ['/app/forecast', '/app/goals'] },
    ],
  },
  {
    id: 'teach', title: 'Teach and run events',
    features: [
      { id: 'courses', title: 'Online courses', text: 'Build a course from chapters and lessons. Students learn in their own portal and see their progress.', points: ['Video, reading and PDF lessons', 'Open lessons all at once or over days', 'Zoom cloud recordings added to the course', 'Files open only for signed-in students'], pages: ['/app/courses', '/app/videos'], added: '2026-12-24' },
      { id: 'community', title: 'Customer community', text: 'A place of your own where customers and students talk, share photos and keep each other going, without giving anybody a phone number.', points: ['Points and a day streak for learning', 'Challenges with a check-in every day', 'Reported posts are hidden until you look'], pages: ['/app/community'], added: '2026-12-29' },
      { id: 'tests', title: 'Tests, quizzes and assignments', text: 'Papers with choices, numbers, written answers and file uploads. Choices, numbers and short answers are checked the moment the paper is handed in.', points: ['Time limit, tries and negative marks', 'Paste many questions from Word', 'Answers are saved as the student goes'], pages: ['/app/tests'], added: '2026-12-24' },
      { id: 'batches', title: 'Batches, attendance and fees', text: 'Class groups with a teacher, days and seats. Mark attendance, bill fees with GST and keep parents informed.', points: ['Month register with percentage', 'Monthly or one-time fees', 'Absent and fee messages to parents', 'Teachers see only their own batches'], pages: ['/app/batches'], added: '2026-12-24' },
      { id: 'video-protection', title: 'Class video protection', text: 'Class videos carry the student\'s name, have no download button and open only for signed-in students, which makes copying harder and shows who shared one.', points: ['Name and customer number on the video', 'A copied video address does not work elsewhere', 'Option: one screen at a time for uploaded videos'], added: '2026-12-24' },
      { id: 'certificates', title: 'Certificates with a QR check', text: 'Give certificates for an event or a course. Anyone can scan the code to see whether a certificate is real.', points: ['Three styles with your logo and signatures', 'Up to 500 at a time', 'Running certificate numbers'], pages: ['/app/certificates'], added: '2026-12-24' },
      { id: 'events', title: 'Events and workshops', text: 'Registration pages for workshops and webinars with free or paid tickets, reminders and QR check-in at the door.', points: ['Paid tickets with Razorpay', 'QR tickets and check-in', 'Reminder emails', 'Every registration becomes a lead'], pages: ['/app/events'] },
    ],
  },
  {
    id: 'start', title: 'Start your business',
    features: [
      { id: 'start-business', title: 'Registration guide and filing dates', text: 'Answer a few questions and see which registrations your business needs, which papers to keep ready and when each filing is due.', points: ['GST, Udyam, FSSAI and more, with the reason', 'Encrypted locker for your papers', 'Reminders for GST, TDS, PF and company filings', 'English and Hindi'], pages: ['/app/business-setup'], added: '2026-12-24' },
      { id: 'brand-kit', title: 'Brand kit', text: 'Name ideas, a logo you can change, a visiting card and a letterhead for a new business.', points: ['Eight logos at a time', 'Download as PNG or SVG', 'Name ideas, with links to the official searches'], pages: ['/app/brand-kit'], added: '2026-12-24' },
      { id: 'website', title: 'Your own website', text: 'Build your business website from ready blocks and show it on your own domain. Enquiries arrive as leads.', points: ['Up to 20 pages', 'Sample pages, or a first version by AI', 'Your domain, with no UBOS name on it', 'Nothing is public until you publish'], pages: ['/app/website'], added: '2026-12-24' },
      { id: 'ready-setup', title: 'Ready setup for your business', text: 'Pick your kind of business and start with its stages, fields, call script, messages and a shorter menu.', points: ['Coaching, clinic, shop, agency, real estate and more', 'Messages in English or Hindi', 'Adds to a running setup without changing it'], pages: ['/app/setup'], added: '2026-12-24' },
      { id: 'registration-partners', title: 'Registrations done for you', text: 'Order a registration inside UBOS. A partner does the work, and the certificate is saved in your locker.', points: ['Prices shown before you order', 'Share only the papers you choose', 'Chat with the partner'], added: '2026-12-24', waits: 'Customers see this only after you add a partner and a service under Setup partners.' },
    ],
  },
  {
    id: 'team', title: 'Run the team',
    features: [
      { id: 'field', title: 'Field sales', text: 'Duty on and off, check-in and check-out at customers with location, voice notes, nearby customers on a map, beat plans, routes travelled and a field report.', points: ['Location only while on duty', 'Check-in against the customer\'s place', 'Beat plans by weekday', 'Daily route and km'], pages: ['/app/field'] },
      { id: 'automation', title: 'Workflows and automation', text: 'Rules and a drag-and-drop flow builder: when a lead arrives, changes stage, misses a follow-up or signs a contract, send messages, assign, create tasks or call your own API.', points: ['Drag-and-drop flow builder', 'Follow-up sequences', 'Scheduled reports by email', 'Processes and approvals'], pages: ['/app/automation', '/app/automation/flows', '/app/automation/schedules', '/app/automation/api-templates', '/app/processes', '/app/approvals'] },
      { id: 'hr', title: 'HR, attendance and leave', text: 'Employee records and documents, attendance with check-in location, leave with balances and approvals, all in the same login.', points: ['Attendance and corrections', 'Leave types and balances', 'Employee documents stored encrypted', 'Self-service for staff'], pages: ['/app/hr', '/app/hr/attendance', '/app/hr/leave', '/app/hr/assets', '/app/me/attendance'] },
      { id: 'support', title: 'Help desk', text: 'Support tickets from calls, email, WhatsApp, walk-ins and the customer portal, with replies emailed to the customer, SLA targets, assignment and a knowledge base.', points: ['SLA targets and breach alerts', 'Ticket assignment', 'Support calls: every customer query by phone goes on a ticket', 'Public help centre', 'Customer portal tickets'], pages: ['/app/tickets', '/app/support-calls', '/app/knowledge'] },
      { id: 'payroll', title: 'Payroll', text: 'Salary structures, monthly payroll runs from the attendance register, and payslips your staff open themselves.', points: ['PF, ESI, professional tax and TDS', 'Bonus, arrears and advances', 'Payslips for staff'], pages: ['/app/payroll', '/app/my-payslips'] },
      { id: 'incentives', title: 'Sales incentives', text: 'Incentive plans on deals won or payments collected, with slabs and targets. Everyone sees what they have earned.', points: ['Up to 12 slabs', 'Monthly targets and caps', 'My incentives page'], pages: ['/app/incentives', '/app/my-incentives'] },
      { id: 'projects', title: 'Projects and timesheets', text: 'Deliver what you sold: tasks on a board, milestones, budget hours, and time logged by the team.', points: ['Task board and milestones', 'Hours against budget', 'Hourly rates per member'], pages: ['/app/projects', '/app/timesheet'] },
      { id: 'team-chat', title: 'Team chat and video meetings', text: 'Channels for each business line and team, private groups and direct messages, with chat about a lead kept beside the lead.', points: ['Channels made for you', 'Chat on leads, customers and tickets', 'Start a video meeting from chat'], pages: ['/app/chat'] },
      { id: 'surveys', title: 'Surveys and ratings', text: 'Ask customers for a star rating and short answers after a ticket is solved or a sale is delivered.', points: ['Up to 10 more questions', 'By email or a link for WhatsApp', 'Automatic or by hand'], pages: ['/app/surveys'], added: '2026-12-24' },
      { id: 'files', title: 'Shared files and folders', text: 'Folders for the whole team or for a few people, with older versions kept, a bin to bring files back, and safe links for people outside.', points: ['Decide who may look, change or share', 'Links with an end date and a password', 'The last 10 versions of every file', 'Every file encrypted on the server'], pages: ['/app/files'], added: '2026-12-29' },
      { id: 'staff-training', title: 'Staff training', text: 'Teach your team with your own courses: videos, reading, PDF files and tests, with a last day and a reminder.', points: ['New people get their courses by themselves', 'See who has finished and who is late', 'Tests are checked by themselves'], pages: ['/app/training'], added: '2026-12-29' },
      { id: 'recruitment', title: 'Hiring', text: 'Your own job page, all candidates in one place, interviews in the calendar and offer letters that are accepted online.', points: ['Job page ready for Google job search', 'Résumé and answers with every candidate', 'Interview invitations by email', 'An accepted offer becomes an employee'], pages: ['/app/recruitment', '/app/recruitment/interviews'], added: '2026-12-24' },
      { id: 'google-reviews', title: 'Google reviews', text: 'Ask every customer for a Google review with one press or by itself after the work is done, and write good replies with AI.', points: ['By email, WhatsApp link or QR code', 'Asks after a solved ticket or finished work', 'Never the same customer again for 6 months', 'Replies written by AI, checked by you'], pages: ['/app/reviews'], added: '2026-12-24' },
    ],
  },
  {
    id: 'grow', title: 'See what is working',
    features: [
      { id: 'reports', title: 'Reports and dashboards', text: 'Dashboards per role, a reports hub, source ROI with ad spend, calling and agent reports, and profit and loss from expenses and income.', points: ['Source ROI and cost per lead', 'Calling and agent reports', 'Profit and loss', 'CSV export'], pages: ['/app/dashboard', '/app/reports', '/app/roi', '/app/expenses', '/app/pnl'] },
      { id: 'ai', title: 'AI assistant', text: 'Call summaries and next steps, AI-written messages and replies, and a win chance for every deal.', points: ['Call summaries', 'Draft WhatsApp and email replies', 'Win chance', 'Your own AI key'], pages: ['/app/ai'] },
      { id: 'security', title: 'Security and control', text: 'Roles with data scope (own, team, business line, organization), two-factor sign-in, Google and Microsoft sign-in, and an audit log of every change.', points: ['Roles and data scopes', 'Two-factor authentication', 'Audit log', 'Security score with what to fix'], pages: ['/app/users', '/app/roles', '/app/org', '/app/workspaces', '/app/audit', '/app/settings/security', '/app/security-centre', '/app/compliance'] },
      { id: 'account-protection', title: 'Account and data protection', text: 'Accounts lock after repeated wrong tries, a password change signs the phone app out, and the phone app follows the same two-factor and network rules as the website.', points: ['Alerts for a new device or changed settings', 'Passwords, keys and files stored safely', 'Files kept by the phone app are locked'], added: '2026-12-24' },
      { id: 'ai-agents', title: 'AI agents', text: 'Give an agent a goal in plain words. It reads the lead, adds notes, plans follow-ups and prepares messages, and asks for your OK where you want it.', points: ['You choose what each agent may do', 'Waiting for OK list', 'Every run is recorded'], pages: ['/app/ai-agents'], added: '2026-12-16' },
      { id: 'journeys', title: 'Journey analytics', text: 'See the paths leads really take from stage to stage, where they get stuck and how long each step takes.', points: ['Flow chart of the stages', 'Most common paths to a win', 'Time spent in each stage'], pages: ['/app/journeys'], added: '2026-12-16' },
      { id: 'visitor-tracking', title: 'Website visitor tracking', text: 'Add one line to your website and see which pages a lead looked at before they contacted you.', points: ['Visits shown on the lead', 'Campaign and ad source kept'], pages: ['/app/tracking'] },
    ],
  },
  {
    id: 'connect', title: 'Connect and make it yours',
    features: [
      { id: 'integrations', title: 'Integrations, API and webhooks', text: 'Connect lead sources, payments, telephony and accounting, or use the API and webhooks with your own systems.', points: ['API keys and signed webhooks', 'Slack and Microsoft Teams alerts', 'Google Sheets and Facebook leads'], pages: ['/app/integrations', '/app/developer', '/app/chat-apps'] },
      { id: 'ai-connections', title: 'UBOS inside Claude and ChatGPT', text: 'Connect UBOS to your AI assistant and ask about your leads in plain words. It sees only what you may see.', points: ['Sign in once to connect', 'Follows your role and data scope'], pages: ['/app/ai-connections'] },
      { id: 'custom-modules', title: 'Custom modules', text: 'Make your own record types, such as vehicles, policies or properties, with the fields you need and links to leads and customers.', points: ['15 field types', 'Open to chosen roles and business lines'], pages: ['/app/custom-objects'] },
      { id: 'marketplace', title: 'App marketplace', text: 'Install apps that add to UBOS, or build one for your own organization.', points: ['See what an app asks for first', 'Tabs and buttons on the lead page'], pages: ['/app/marketplace'], added: '2026-12-16' },
      { id: 'sandbox', title: 'Sandbox', text: 'Try new stages, rules and flows in a copy of your setup before your team sees them.', points: ['A separate copy of your settings', 'Your live data stays untouched'], pages: ['/app/sandbox'], added: '2026-12-16' },
      { id: 'languages', title: 'Hindi and other currencies', text: 'Each person picks English or Hindi for their screens, and quotes can go out in other currencies.', points: ['English and Hindi screens', '23 currencies for quotes'] },
      { id: 'iphone-app', title: 'iPhone app', text: 'Leads, follow-ups and calls on the iPhone.', points: ['Follow-up reminders', 'Works with the same login'], added: '2026-12-16', waits: 'Switch this on once the iPhone app is in the App Store.' },
      { id: 'self-hosted', title: 'UBOS on your own server', text: 'Run UBOS on your own Linux server, with your data on your premises.', points: ['Install and update with one command', 'Automatic backup before each update'], added: '2026-12-16', waits: 'Switch this on if you want to sell self-hosted licences on the website.' },
    ],
  },
];

/** Menu pages that are not a feature to advertise. Everything else in the menu must be in a feature's `pages`. */
export const NOT_ON_WEBSITE = ['/app/billing'];

export const SITE_FEATURES: Feature[] = FEATURE_GROUPS.flatMap((g) => g.features);
/** What the owner chose in the Platform Console, by feature id. A feature that is not in it follows the list above. */
export type FeatureChoices = Record<string, boolean>;
export const NEW_DAYS = 30;

/** Is this feature on the website? The owner's choice first; without one, everything except what still waits. */
export const isShown = (f: Feature, choices: FeatureChoices) => (Object.hasOwn(choices, f.id) ? choices[f.id] : !f.waits);
/** Keeps only true/false for features that exist, whatever was stored or received. */
export function cleanChoices(raw: unknown): FeatureChoices {
  if (!raw || typeof raw !== 'object') return {};
  const all = raw as Record<string, unknown>;
  return Object.fromEntries(SITE_FEATURES.filter((f) => Object.hasOwn(all, f.id) && typeof all[f.id] === 'boolean').map((f) => [f.id, all[f.id] as boolean]));
}
/** The groups as the website shows them, without groups that have nothing left. */
export const shownGroups = (choices: FeatureChoices): FeatureGroup[] =>
  FEATURE_GROUPS.map((g) => ({ ...g, features: g.features.filter((f) => isShown(f, choices)) })).filter((g) => g.features.length);
export function isNewFeature(f: Feature, now: Date): boolean {
  if (!f.added) return false;
  const age = now.getTime() - Date.parse(`${f.added}T00:00:00+05:30`);
  return age >= 0 && age < NEW_DAYS * 86_400_000;
}
/** The newest features first, for "New in UBOS". On the same day, one from each group before a second from any. */
export function newFeatures(groups: FeatureGroup[], now: Date, max = 8): Feature[] {
  return groups.flatMap((g) => g.features.filter((f) => isNewFeature(f, now)).map((f, turn) => ({ f, turn })))
    .sort((a, b) => b.f.added!.localeCompare(a.f.added!) || a.turn - b.turn).slice(0, max).map((x) => x.f);
}
