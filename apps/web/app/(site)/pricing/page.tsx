import { demoUrl } from '@/lib/site-features';
import { PricingPlans, type Pricing } from '@/components/marketing/PricingPlans';

// A static page rebuilt in the background at most every 5 minutes, so a price change in the Platform Console shows here
// within 5 minutes without a new deploy (and title / description stay in the page head for search engines).
export const revalidate = 300;

/** API address as the web server reaches it (API_INTERNAL_URL when the server should skip the public address). */
const API = (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/+$/, '');

async function loadPricing(): Promise<Pricing | null> {
  try {
    const r = await fetch(`${API}/public/v1/signup/pricing`, { next: { revalidate }, signal: AbortSignal.timeout(3000) });
    return r.ok ? ((await r.json()) as Pricing) : null;
  } catch {
    return null; // API unreachable: the browser loads the prices instead
  }
}

export default async function PricingPage() {
  return <PricingPlans initial={await loadPricing()} demoUrl={await demoUrl()} />;
}
