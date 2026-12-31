import type { FeatureKey } from './permissions';

/**
 * What the Platform Console counts under Usage & space: one line per thing customers do, with the licence services it
 * belongs to. Building a new service? Add its line here (feature-usage.test.ts fails while a service has none) and its
 * count in apps/api/src/platform/usage-counts.ts (the build fails without it). Numbers only, never a customer's data.
 */
export interface UseLine { key: string; label: string; services: readonly FeatureKey[] }

/** The everyday work. Calls and attendance grow every day, so only the last 30 days count. */
export const EVERYDAY_USES = [
  { key: 'lead', label: 'Leads', services: ['module.crm'] },
  { key: 'customer', label: 'Customers', services: ['module.crm'] },
  { key: 'call', label: 'Calls in the last 30 days', services: ['module.followups'] },
  { key: 'phone', label: 'Phones connected for SIM calling', services: ['module.sim_calling'] },
  { key: 'ivrNumber', label: 'Numbers with call routing', services: ['module.telephony'] },
  { key: 'chat', label: 'WhatsApp, website and social chats', services: ['module.whatsapp'] },
  { key: 'emailCampaign', label: 'Email campaigns', services: ['module.marketing'] },
  { key: 'landingPage', label: 'Live landing pages', services: ['module.marketing'] },
  { key: 'quote', label: 'Quotes', services: ['module.crm'] },
  { key: 'invoice', label: 'Bills', services: ['module.finance', 'svc.invoices'] },
  { key: 'salesOrder', label: 'Sales orders', services: ['svc.orders'] },
  { key: 'stock', label: 'Products in stock', services: ['module.inventory'] },
  { key: 'contract', label: 'Contracts', services: ['svc.contracts'] },
  { key: 'process', label: 'Processes after a sale', services: ['svc.processes'] },
  { key: 'expense', label: 'Expenses', services: ['svc.expenses', 'svc.pnl'] },
  { key: 'accounting', label: 'Entries sent to Tally or Zoho Books', services: ['svc.accounting'] },
  { key: 'ticket', label: 'Support tickets', services: ['module.support'] },
  { key: 'employee', label: 'Employees', services: ['module.hrms', 'svc.hr_employees'] },
  { key: 'attendance', label: 'Attendance days in the last 30 days', services: ['svc.hr_attendance'] },
  { key: 'payslip', label: 'Payslips', services: ['svc.hr_payroll'] },
  { key: 'asset', label: 'Office assets', services: ['svc.hr_assets'] },
  { key: 'incentive', label: 'Incentive statements', services: ['svc.incentives'] },
  { key: 'project', label: 'Projects', services: ['module.projects'] },
  { key: 'timeEntry', label: 'Timesheet entries', services: ['svc.timesheets'] },
  { key: 'visit', label: 'Field visits', services: ['module.field'] },
  { key: 'event', label: 'Events', services: ['module.events'] },
  { key: 'partner', label: 'Partners and dealers', services: ['module.partners'] },
  { key: 'automation', label: 'Rules and flows switched on', services: ['module.workflows'] },
  { key: 'app', label: 'Connected apps', services: ['module.integrations'] },
  { key: 'aiRequest', label: 'AI requests', services: ['module.ai', 'svc.ai_assistant'] },
  { key: 'agentRun', label: 'Runs of AI agents', services: ['svc.ai_agents'] },
  { key: 'customRecord', label: 'Records in custom modules', services: ['svc.custom_modules'] },
] as const satisfies readonly UseLine[];

export const NEWER_USES = [
  { key: 'bulkCall', label: 'Calls from calling campaigns', services: ['svc.bulkcalls'] },
  { key: 'aiCall', label: 'Calls by AI callers', services: ['svc.ai_calls'] },
  { key: 'students', label: 'Students with access', services: ['svc.access'] },
  { key: 'course', label: 'Published courses', services: ['svc.courses'] },
  { key: 'video', label: 'Class videos', services: ['svc.class_videos'] },
  { key: 'test', label: 'Tests', services: ['svc.tests'] },
  { key: 'batch', label: 'Batches', services: ['svc.batches'] },
  { key: 'certificate', label: 'Certificates given', services: ['svc.certificates'] },
  { key: 'membership', label: 'Running memberships', services: ['svc.memberships'] },
  { key: 'checkout', label: 'Paid checkout orders', services: ['svc.checkout'] },
  { key: 'directBill', label: 'Bills without a lead', services: ['svc.invoices'] },
  { key: 'posSale', label: 'Sales at the shop counter', services: ['svc.pos'] },
  { key: 'storeOrder', label: 'Orders in the online store', services: ['svc.store'] },
  { key: 'bankLine', label: 'Bank statement lines in the books', services: ['svc.books'] },
  { key: 'ownApp', label: 'Own apps installed by customers', services: ['svc.ownapp'] },
  { key: 'purchase', label: 'Purchase bills', services: ['svc.purchases'] },
  { key: 'gstReturn', label: 'GST returns filed', services: ['svc.gst'] },
  { key: 'einvoice', label: 'E-invoices', services: ['svc.einvoice'] },
  { key: 'eway', label: 'E-way bills', services: ['svc.einvoice'] },
  { key: 'lot', label: 'Batches and serial numbers', services: ['svc.lots'] },
  { key: 'parcel', label: 'Courier parcels', services: ['svc.courier'] },
  { key: 'bulkMessage', label: 'People reached with bulk messages', services: ['svc.bulk_messages'] },
  { key: 'waTemplate', label: 'WhatsApp templates approved by Meta', services: ['svc.whatsapp_crm'] },
  { key: 'waOrder', label: 'Orders from WhatsApp', services: ['svc.whatsapp_shop'] },
  { key: 'social', label: 'Social media posts', services: ['svc.social'] },
  { key: 'review', label: 'Google review requests', services: ['svc.reviews'] },
  { key: 'candidate', label: 'Job candidates', services: ['svc.recruitment'] },
  { key: 'sharedFile', label: 'Shared files', services: ['svc.files'] },
  { key: 'trainee', label: 'Staff in training', services: ['svc.training'] },
  { key: 'communityPost', label: 'Community posts', services: ['svc.community'] },
  { key: 'loyalty', label: 'Loyalty points on', services: ['svc.loyalty'] },
  { key: 'survey', label: 'Survey answers', services: ['svc.surveys'] },
  { key: 'affiliate', label: 'Affiliates', services: ['svc.affiliates'] },
  { key: 'website', label: 'Live websites', services: ['svc.website'] },
] as const satisfies readonly UseLine[];

export type Use = (typeof EVERYDAY_USES)[number]['key'] | (typeof NEWER_USES)[number]['key'];
export const USES: readonly (UseLine & { key: Use })[] = [...EVERYDAY_USES, ...NEWER_USES];
