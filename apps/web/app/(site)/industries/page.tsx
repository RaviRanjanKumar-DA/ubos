import Link from 'next/link';
import { Icon } from '@/components/Icon';
import type { Metadata } from 'next';
import { INDUSTRIES, shownIndustries } from '@ubos/shared';
import { siteTexts } from '@/lib/site-features';
import { JsonLd } from '@/components/JsonLd';
import { breadcrumbSchema, pageMeta, webPageSchema } from '@/lib/seo';

const DESC = `CRM and business software shaped for ${INDUSTRIES.slice(0, 6).map((i) => i.name.toLowerCase()).join(', ')} and more.`;
export const metadata: Metadata = pageMeta({
  title: 'Industries: CRM for Real Estate, Education, Clinics, Travel and More',
  description: DESC,
  path: '/industries',
  keywords: INDUSTRIES.map((i) => `CRM for ${i.name.toLowerCase()}`),
});

/** Every business category UBOS serves, with how many planned additions each has. */
export default async function IndustriesPage() {
  const industries = shownIndustries(await siteTexts());
  return (
    <>
      <JsonLd data={[webPageSchema({ name: 'Industries', description: DESC, path: '/industries', type: 'CollectionPage' }), breadcrumbSchema([{ name: 'Industries', path: '/industries' }])]} />
      <section className="s-page-head"><div className="s-wrap"><h1>UBOS for every kind of business</h1><p>One system shaped for your industry today, with industry packs added phase by phase.</p></div></section>
      <section className="s-sec"><div className="s-wrap"><div className="s-inds">
        {industries.map((i) => (
          <Link key={i.slug} href={`/industries/${i.slug}`} className="s-ind">
            <Icon name={i.icon} className="s-ic" /><b>{i.name}</b><span>{i.headline}</span>
            {!!i.soon?.length && <small className="s-soon-n">+ {i.soon.length} coming in upcoming phases</small>}
          </Link>
        ))}
      </div></div></section>
    </>
  );
}
