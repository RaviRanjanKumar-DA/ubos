/**
 * Legal pages for the public website. The company details come from the Platform Console (Settings → Legal pages), or
 * from the older server settings NEXT_PUBLIC_LEGAL_NAME, NEXT_PUBLIC_LEGAL_ADDRESS, NEXT_PUBLIC_LEGAL_EMAIL,
 * NEXT_PUBLIC_GRIEVANCE_OFFICER and NEXT_PUBLIC_LEGAL_CITY. Until there are some the pages show a draft notice.
 * Have a lawyer review the text before going live.
 */
import { cache } from 'react';
import { publicLegal, type SiteLegal } from '@ubos/shared';
import { API } from './site-features';

const ENV: SiteLegal = {
  name: process.env.NEXT_PUBLIC_LEGAL_NAME?.trim() ?? '', address: process.env.NEXT_PUBLIC_LEGAL_ADDRESS?.trim() ?? '', email: process.env.NEXT_PUBLIC_LEGAL_EMAIL?.trim() ?? '',
  phone: '', city: process.env.NEXT_PUBLIC_LEGAL_CITY?.trim() ?? '', grievance: process.env.NEXT_PUBLIC_GRIEVANCE_OFFICER?.trim() ?? '',
};
const BLANK: SiteLegal = { name: '[Company legal name]', address: '[Registered office address]', email: '[legal contact email]', phone: '', city: '[city]', grievance: '[Grievance Officer name]' };
export const LEGAL_UPDATED = '31 December 2026';
// The last answer: while the API restarts, the details must not turn back into a draft.
let last: SiteLegal | null = null;

/** The company behind the website, and whether its details are still missing. Changes show within 5 minutes. */
export const siteLegal = cache(async (): Promise<{ info: SiteLegal; draft: boolean }> => {
  try {
    const r = await fetch(`${API}/public/v1/site/legal`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(3000) });
    if (r.ok) { const { legal } = (await r.json()) as { legal?: unknown }; last = legal ? publicLegal({ ...legal, show: true }) : null; }
  } catch { /* API unreachable: keep the last answer */ }
  const from = last ?? ENV;
  const info = Object.fromEntries(Object.entries(BLANK).map(([k, v]) => [k, from[k as keyof SiteLegal] || v])) as unknown as SiteLegal;
  return { info, draft: !from.name || !from.email };
});

export interface LegalDoc { slug: string; title: string; intro: string; sections: { h: string; p: string[] }[] }
/** Addresses of the pages, for the sitemap and the menu. */
export const LEGAL_SLUGS = ['terms', 'privacy', 'disclaimer', 'refunds'] as const;

const phone = (l: SiteLegal) => (l.phone ? ` Phone: ${l.phone}.` : '');
export const legalDocs = (L: SiteLegal): LegalDoc[] => [
  {
    slug: 'terms', title: 'Terms of Service',
    intro: `These terms are an agreement between ${L.name} ("we", "us") and the organization that signs up for UBOS ("you", "the customer"). By creating an account or using UBOS you accept them on behalf of your organization.`,
    sections: [
      { h: '1. The service', p: ['UBOS is a cloud software service for managing leads, customers, communication, sales, billing and books, shops, courses, websites, field teams, HR and reports. Features available to you depend on the plan you buy. Features described as "coming" or "in upcoming phases" are not part of the service until they are released.'] },
      { h: '2. Accounts and users', p: ['You are responsible for the people you invite, the roles you give them and everything done under your organization\'s accounts. Keep passwords and two-factor devices safe and tell us at once if you suspect unauthorised access.', 'You must be legally able to enter into contracts and must give accurate business details, including GST details where applicable.'] },
      { h: '3. Your data', p: ['You own the data you put into UBOS ("Customer Data"), including leads, customers, messages and call recordings. You give us permission to store and process it only to provide, secure and support the service, as described in the Privacy Policy.', 'For personal data of your leads, customers and staff, you are the Data Fiduciary and we act as your Data Processor under the Digital Personal Data Protection Act, 2023. You are responsible for having a lawful basis and any consent needed to collect that data and to contact those people.'] },
      { h: '4. Acceptable use', p: ['You will not use UBOS to send spam or unsolicited commercial messages, to break the TRAI rules on commercial communication (including DLT registration and DND preferences), the WhatsApp Business and Meta platform policies, or any other law.', 'You will not record calls without telling the other party where the law requires it, upload unlawful content, try to access other organizations\' data, probe or overload the service, or resell it without our written agreement.', 'We may suspend accounts that put the service, other customers or the public at risk. Where we can, we will warn you first.'] },
      { h: '5. Third-party services', p: ['UBOS connects to services you choose, such as WhatsApp Cloud API, Facebook and Instagram, Razorpay, Cashfree, telephony and AI calling providers, SMS providers, Shiprocket, LinkedIn, Google Business Profile, Zoom, Gmail, Outlook, Tally, Zoho and AI providers. Your use of them is governed by their own terms and charges. We are not responsible for their availability or for what they do with data you send them.'] },
      { h: '6. Fees and payment', p: ['Plans are charged per user for the billing period you choose, plus GST. Fees are payable in advance. Prices are shown on the Pricing page and in the console and may change with at least 30 days\' notice, effective from your next renewal.', 'If payment is overdue we may limit the account to read-only after notice. Refunds are covered by the Refund and Cancellation Policy.'] },
      { h: '7. Trials', p: ['Free trials last for the period shown at sign-up. Trial accounts may have limits and may be removed after the trial ends if you do not subscribe. Export anything you need before then.'] },
      { h: '8. Availability and support', p: ['We aim to keep UBOS available at all times but do not promise uninterrupted service. Planned maintenance will be announced where possible. Support is provided through the channels listed in the app.'] },
      { h: '9. Ending the agreement', p: ['You may cancel at any time; the subscription runs until the end of the paid period. We may end the agreement if you seriously breach these terms and do not fix the breach within 15 days of notice.', 'After the account ends you can request an export of your Customer Data for 30 days. After that we delete it from live systems, and from backups as they expire, unless the law requires us to keep it.'] },
      { h: '10. Intellectual property', p: ['UBOS, its software, design and brand belong to us and our licensors. You get a limited, non-transferable right to use the service during your subscription. Feedback you give us may be used to improve UBOS without any obligation to you.'] },
      { h: '11. Liability', p: ['The service is provided "as is" to the extent the law allows. We are not liable for indirect or consequential losses, lost profits, lost business or lost data caused by events outside our reasonable control.', 'Our total liability for any claim is limited to the fees you paid us in the 12 months before the claim arose.'] },
      { h: '12. Indemnity', p: ['You will compensate us for claims made by third parties arising from your Customer Data, your messages and calls, or your breach of these terms or the law.'] },
      { h: '13. Changes', p: ['We may update these terms. We will tell you about material changes by email or in the app at least 15 days before they take effect. Continuing to use UBOS after that means you accept the updated terms.'] },
      { h: '14. Governing law', p: [`These terms are governed by the laws of India. Courts at ${L.city} have exclusive jurisdiction.`] },
      { h: '15. Contact', p: [`${L.name}, ${L.address}. Email: ${L.email}.${phone(L)}`] },
    ],
  },
  {
    slug: 'privacy', title: 'Privacy Policy',
    intro: `This policy explains how ${L.name} collects and uses personal data through the UBOS website and service, in line with the Digital Personal Data Protection Act, 2023 and the Information Technology Act, 2000 and its rules.`,
    sections: [
      { h: '1. Two kinds of data', p: ['Account data: details of the people who sign up for and use UBOS (name, work email, mobile, organization, billing and GST details, sign-in records). For this data we are the Data Fiduciary.', 'Customer Data: leads, customers, staff records, messages, call recordings and files that our customers put into UBOS. For this data our customer is the Data Fiduciary and we process it only on their instructions. If you are a lead or customer of a business that uses UBOS, contact that business first about your data.'] },
      { h: '2. What we collect', p: ['Details you give us when you request a demo, start a trial, buy a plan or contact support.', 'Usage and device data needed to run and secure the service: IP address, browser, sign-in times, actions recorded in the audit log, and error logs.', 'For field staff of our customers, location is collected only while the staff member is on duty or checking in, as configured by their organization.', 'The website uses cookies and local storage needed for sign-in and preferences. It also keeps a random visitor ID and where your first visit came from (for example a search, an ad or a campaign link) in your browser\'s local storage, and records the pages you view on our website, so we can see which pages help and follow up when you start a trial or request a demo. Page views are counted without cookies: we do not store your IP address, the visitor count uses an anonymous code that changes every day, and nothing is counted when your browser sends Do Not Track or Global Privacy Control. We do not share these records with anyone.', 'Our public website pages (home, features, pricing, industries and legal pages) also load Google Tag Manager, which can run Google measurement tools such as Google Analytics. Google then receives your IP address, browser details and the pages you view, and may set cookies. It is not loaded on the sign-in, sign-up and payment pages or inside UBOS, so Google gets no Customer Data through it, and it is not loaded when your browser sends Do Not Track or Global Privacy Control.', 'You can clear cookies and local storage at any time by clearing your browser\'s site data.'] },
      { h: '3. Why we use it', p: ['To provide, secure and support the service; to bill you and meet tax and legal duties; to reply to your requests; and to tell you about changes to the service. We send marketing messages only with your consent, and you can opt out at any time.', 'We do not sell personal data, and we do not use Customer Data to train AI models. AI features run only when your organization turns them on, using the AI provider it configures.'] },
      { h: '4. Who we share it with', p: ['Service providers that help us run UBOS (hosting, email delivery, payments), bound by confidentiality and data protection terms.', 'Google, for measuring visits to our public website, as described in section 2.', 'Third-party services your organization connects, such as WhatsApp, Meta, Razorpay, telephony, courier, AI or email providers, when you use those features.', 'Authorities, when the law requires it.'] },
      { h: '5. Security', p: ['Each organization\'s data is kept separate at the database level. Passwords are hashed, connection secrets and call recordings are encrypted, two-factor sign-in is available, access is controlled by roles, and important changes are recorded in an audit log. No system is perfectly secure; if a personal data breach happens we will notify affected customers and the Data Protection Board as the law requires.'] },
      { h: '6. How long we keep it', p: ['Account data is kept while the account is active and afterwards as long as tax and legal records require. Customer Data is kept as set out in the Terms of Service, and call recordings for the retention period of your plan or setting.'] },
      { h: '7. Your rights', p: ['You may ask to access, correct, complete or erase your personal data, withdraw consent, and nominate someone to exercise these rights for you. You may also raise a grievance with us, and if not resolved, with the Data Protection Board of India.', 'Businesses using UBOS can handle such requests from their own leads and customers using the data-protection tools inside UBOS.'] },
      { h: '8. Children', p: ['UBOS is a business service and is not meant for children. We do not knowingly collect children\'s data for our own purposes.'] },
      { h: '9. Grievance Officer', p: [`${L.grievance}, ${L.name}, ${L.address}. Email: ${L.email}.${phone(L)} We will acknowledge grievances within 24 hours and aim to resolve them within 15 days.`] },
      { h: '10. Changes', p: ['We will post updates here with a new date, and tell account owners about material changes.'] },
    ],
  },
  {
    slug: 'disclaimer', title: 'Disclaimer',
    intro: 'Please read this before relying on the UBOS website or service.',
    sections: [
      { h: 'Website information', p: ['Content on this website is for general information about UBOS. We try to keep it accurate and current but do not guarantee that it is complete or error-free. Features marked "coming" or "in upcoming phases" are plans, not commitments, and their timing and scope may change.'] },
      { h: 'Examples and results', p: ['Examples, sample screens and descriptions of how businesses use UBOS are illustrations. Results depend on how each business uses the service; we do not promise any particular increase in leads, sales or revenue.'] },
      { h: 'Not professional advice', p: ['UBOS provides tools for invoices, GST returns, books, registrations, payroll, HR, data protection and similar tasks, but nothing in UBOS or on this website is legal, tax, accounting or financial advice. Check figures and compliance requirements with a qualified professional.'] },
      { h: 'AI features', p: ['AI summaries, suggested replies and win chances are generated automatically and can be wrong. Review them before acting or sending them to customers.'] },
      { h: 'Third parties', p: ['Names of other products and services (such as WhatsApp, Facebook, Instagram, Razorpay, Gmail, Outlook, Tally, Zoho, Exotel, Knowlarity, CallerDesk, Shiprocket, LinkedIn, Google and Zoom) belong to their owners and are used only to describe integrations. Their mention does not mean they endorse UBOS. We are not responsible for their services or websites.'] },
      { h: 'Your compliance', p: ['You are responsible for using UBOS lawfully, including consent for calls, messages and recordings, TRAI DLT rules and platform policies.'] },
    ],
  },
  {
    slug: 'refunds', title: 'Refund and Cancellation Policy',
    intro: `This policy applies to UBOS subscriptions and services bought from ${L.name}.`,
    sections: [
      { h: 'Free trial', p: ['Try UBOS free for the trial period before paying. No charge is made during the trial.'] },
      { h: 'Cancelling a subscription', p: ['You can cancel at any time from the billing page or by writing to us. The subscription stays active until the end of the period already paid, and will not renew.'] },
      { h: 'Refunds', p: ['Monthly subscriptions are not refunded once the billing period has started.', 'Yearly subscriptions cancelled within 7 days of the first payment are refunded in full. After that, they are not refunded for the remaining period.', 'Users removed in the middle of a period are not refunded; you can reassign the licence to another user.', 'If you were charged twice or charged in error, we refund the extra amount in full.'] },
      { h: 'Setup and consulting services', p: ['One-time services (such as WhatsApp setup, data migration or automation consulting) can be cancelled for a full refund before work starts. Once work has started, refunds are limited to the part not yet delivered.'] },
      { h: 'How refunds are paid', p: ['Approved refunds go back to the original payment method within 7–10 working days, through Razorpay or your bank. GST is adjusted with a credit note where applicable.'] },
      { h: 'Contact', p: [`Write to ${L.email} with your organization code and payment reference.`] },
    ],
  },
];
