import type { Metadata } from 'next';
import { JsonLd } from '@/components/JsonLd';
import { breadcrumbSchema, pageMeta, webPageSchema } from '@/lib/seo';

const DESC = 'Simple per-user pricing, billed monthly or yearly with a discount, plus a free trial. Prices in INR, excluding GST.';
export const metadata: Metadata = pageMeta({
  title: 'Pricing: Simple Per-User Plans with a Free Trial',
  description: DESC,
  path: '/pricing',
  keywords: ['CRM pricing India', 'CRM price per user', 'affordable CRM'],
});

/** The pricing page itself is a client page (prices load from the API), so its metadata and schema live here. */
export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return <><JsonLd data={[webPageSchema({ name: 'Pricing', description: DESC, path: '/pricing' }), breadcrumbSchema([{ name: 'Pricing', path: '/pricing' }])]} />{children}</>;
}
