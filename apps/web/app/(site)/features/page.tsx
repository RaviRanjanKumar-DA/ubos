import type { Metadata } from 'next';
import { isNewFeature } from '@ubos/shared';
import { siteGroups } from '@/lib/site-features';
import { JsonLd } from '@/components/JsonLd';
import { breadcrumbSchema, pageMeta, webPageSchema } from '@/lib/seo';

const DESC = 'Lead capture and management, calling with recordings, IVR, WhatsApp CRM, SMS and email campaigns, GST invoices, shop counter, online store, books, purchases, contracts with e-signature, field sales, workflows, HR, hiring, payroll, help desk, online courses, your own website, reports and AI.';
export const generateMetadata = async (): Promise<Metadata> => pageMeta({
  title: 'Features: Leads, Calling, WhatsApp, Invoices, Field Sales and HR',
  description: DESC,
  path: '/features',
  keywords: (await siteGroups()).flatMap((g) => g.features.map((f) => f.title.toLowerCase())),
});

/** Every UBOS feature, grouped, each with an anchor the menus link to. */
export default async function FeaturesPage() {
  const groups = await siteGroups();
  const now = new Date();
  return (
    <>
      <JsonLd data={[webPageSchema({ name: 'Features', description: DESC, path: '/features' }), breadcrumbSchema([{ name: 'Features', path: '/features' }])]} />
      <section className="s-page-head"><div className="s-wrap"><h1>Features that run your whole sales and business</h1><p>Everything below is part of UBOS today.</p>
        <nav className="s-jump">{groups.map((g) => <a key={g.id} href={`#group-${g.id}`}>{g.title}</a>)}</nav></div></section>
      {groups.map((g, gi) => (
        <section key={g.id} id={`group-${g.id}`} className={`s-sec s-anchor${gi % 2 ? ' alt' : ''}`}>
          <div className="s-wrap">
            <h2 className="s-kicker">{g.title}</h2>
            <div className="s-flist">
              {g.features.map((f) => (
                <article key={f.id} id={f.id} className="s-fitem">
                  <h3>{f.title}{isNewFeature(f, now) && <> <span className="s-badge">New</span></>}</h3>
                  <p>{f.text}</p>
                  <ul>{f.points.map((p) => <li key={p}>{p}</li>)}</ul>
                </article>
              ))}
            </div>
          </div>
        </section>
      ))}
    </>
  );
}
