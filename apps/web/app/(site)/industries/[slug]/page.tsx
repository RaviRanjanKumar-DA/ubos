import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { INDUSTRIES, shownIndustries } from '@ubos/shared';
import { demoUrl, siteTexts } from '@/lib/site-features';
import type { Metadata } from 'next';
import { JsonLd } from '@/components/JsonLd';
import { breadcrumbSchema, pageMeta, webPageSchema } from '@/lib/seo';

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const ind = shownIndustries(await siteTexts()).find((i) => i.slug === slug);
  if (!ind) return { title: 'Not found', robots: { index: false } };
  return pageMeta({
    title: `CRM for ${ind.name}: ${ind.headline}`,
    description: ind.text,
    path: `/industries/${ind.slug}`,
    keywords: [`CRM for ${ind.name.toLowerCase()}`, `${ind.name.toLowerCase()} software`, ...ind.uses.map((u) => u.title.toLowerCase())],
  });
}

/** How UBOS is used in one industry. */
export function generateStaticParams() { return INDUSTRIES.map((i) => ({ slug: i.slug })); }

export default async function IndustryPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const ind = shownIndustries(await siteTexts()).find((i) => i.slug === slug);
  if (!ind) notFound();
  const DEMO_URL = await demoUrl();
  return (
    <>
      <JsonLd data={[webPageSchema({ name: `CRM for ${ind.name}`, description: ind.text, path: `/industries/${ind.slug}` }), breadcrumbSchema([{ name: 'Industries', path: '/industries' }, { name: ind.name, path: `/industries/${ind.slug}` }])]} />
      <section className="s-page-head"><div className="s-wrap">
        <p className="s-kicker"><Icon name={ind.icon} className="s-ic" /> UBOS for {ind.name.toLowerCase()}</p>
        <h1>{ind.headline}</h1><p>{ind.text}</p>
        <a href={DEMO_URL} className="s-btn big">Request a demo</a>
      </div></section>
      <section className="s-sec"><div className="s-wrap"><div className="s-cards">
        {ind.uses.map((u) => <div key={u.title} className="s-card"><h3>{u.title}</h3><p>{u.text}</p></div>)}
      </div>
      {!!ind.soon?.length && (
        <div className="s-soon">
          <h2><span className="s-badge">Coming</span> In upcoming phases</h2>
          <ul>{ind.soon.map((x) => <li key={x}>{x}</li>)}</ul>
          <p className="s-muted">These are on the UBOS roadmap and not available yet.</p>
        </div>
      )}
      <p className="s-center"><Link href="/features">See all features →</Link> · <Link href="/industries">All industries</Link></p></div></section>
    </>
  );
}
