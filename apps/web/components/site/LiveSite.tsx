import Script from 'next/script';
import type { SitePage, SiteView } from '@ubos/shared';
import { EnquiryForm } from '@/components/marketing/EnquiryForm';
import { JsonLd } from '@/components/JsonLd';
import { PUBLIC_API } from '@/lib/public-api';
import { SiteBlocks } from './SiteBlocks';
import { SiteShell } from './SiteShell';

/** One page of a published website. `origin` is its real address; `trackingKey` turns on the visitor counter. */
export function LiveSite({ site, page, base, origin, shop, trackingKey }: { site: SiteView; page: SitePage; base: string; origin: string; shop: boolean; trackingKey: string | null }) {
  const { info } = site;
  const faq = page.blocks.filter((b) => b.type === 'faq').flatMap((b) => b.items ?? []);
  return (
    <SiteShell site={site} base={base} current={page.slug} shop={shop}>
      <SiteBlocks blocks={page.blocks} site={site} base={base} form={(slug) => <EnquiryForm org={site.org} formSlug={slug} />} />
      {!page.slug && <JsonLd data={{ '@context': 'https://schema.org', '@type': 'Organization', name: site.name, url: origin, ...(info.phone ? { telephone: info.phone } : {}), ...(info.email ? { email: info.email } : {}), ...(info.address ? { address: info.address } : {}), sameAs: Object.values(info.socials).filter(Boolean) }} />}
      {!!faq.length && <JsonLd data={{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) }} />}
      {trackingKey && <Script src={`${PUBLIC_API}/public/track/${encodeURIComponent(site.org)}/${encodeURIComponent(trackingKey)}/t.js`} strategy="afterInteractive" />}
    </SiteShell>
  );
}
