import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LEGAL_SLUGS, LEGAL_UPDATED, legalDocs, siteLegal } from '@/lib/legal';
import type { Metadata } from 'next';
import { JsonLd } from '@/components/JsonLd';
import { breadcrumbSchema, clip, pageMeta } from '@/lib/seo';

export async function generateMetadata({ params }: { params: Promise<{ doc: string }> }): Promise<Metadata> {
  const { doc } = await params;
  const d = legalDocs((await siteLegal()).info).find((x) => x.slug === doc);
  if (!d) return { title: 'Not found', robots: { index: false } };
  return pageMeta({ title: d.title, description: clip(d.intro), path: `/legal/${d.slug}` });
}

export function generateStaticParams() { return LEGAL_SLUGS.map((doc) => ({ doc })); }

/** Terms, privacy, disclaimer and refund policy. */
export default async function LegalPage({ params }: { params: Promise<{ doc: string }> }) {
  const { doc } = await params;
  const { info, draft } = await siteLegal();
  const docs = legalDocs(info), d = docs.find((x) => x.slug === doc);
  if (!d) notFound();
  return (
    <section className="s-sec"><JsonLd data={breadcrumbSchema([{ name: d.title, path: `/legal/${d.slug}` }])} /><div className="s-wrap s-legal">
      <nav className="s-legal-nav" aria-label="Legal">{docs.map((x) => <Link key={x.slug} href={`/legal/${x.slug}`} className={x.slug === d.slug ? 'on' : ''}>{x.title}</Link>)}</nav>
      <article>
        {draft && <p className="s-draft">Draft: company details are not filled in yet, and this text should be reviewed by a lawyer before launch.</p>}
        <h1>{d.title}</h1>
        <p className="s-muted">Last updated {LEGAL_UPDATED}</p>
        <p>{d.intro}</p>
        {d.sections.map((s) => <section key={s.h}><h2>{s.h}</h2>{s.p.map((p) => <p key={p}>{p}</p>)}</section>)}
      </article>
    </div></section>
  );
}
