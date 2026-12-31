import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { HERO_CHIPS, newFeatures, shownFaqs, shownIndustries } from '@ubos/shared';
import { demoUrl, siteGroups, siteTexts } from '@/lib/site-features';
import type { Metadata } from 'next';
import { JsonLd } from '@/components/JsonLd';
import { SITE, faqSchema, pageMeta, softwareSchema } from '@/lib/seo';

export const metadata: Metadata = pageMeta({
  title: `${SITE.name}: CRM, Calling, WhatsApp and GST Invoicing for Indian Businesses`,
  absoluteTitle: true,
  description: 'Capture every lead, call with recordings, chat on WhatsApp, send GST invoices, sell in your shop and online, run HR and see reports in one system. Request a demo or start a free trial.',
  path: '/',
  keywords: ['all in one business software', 'lead capture from Facebook ads', 'CRM with WhatsApp integration'],
});

/** One example lead moving through UBOS — every step is a real UBOS feature. */
const JOURNEY = [
  { icon: 'leads', t: 'New enquiry from Facebook Lead Ads', s: 'Duplicate check passed · source tracked' },
  { icon: 'funnel', t: 'Assigned to the next counsellor', s: 'Round-robin rule · business line: Sales' },
  { icon: 'chat', t: 'WhatsApp welcome template sent', s: 'Automation · 30 seconds after arrival' },
  { icon: 'calls', t: 'Call connected · 4 min', s: 'Recording saved · AI summary ready' },
  { icon: 'pin', t: 'Visit checked in at the customer', s: 'Field sales · 120 m from saved place' },
  { icon: 'receipt', t: 'Paid through Razorpay link', s: 'GST invoice and receipt sent' },
];

const INTRO = 'UBOS runs your sales and your business: leads, calling, WhatsApp, GST billing, shop counter and online store, books, field visits, online courses, your website, HR and reports, with a separate space for every business line.';

/** Cards per group on the home page; the Features page has them all. */
const CARDS = 3;

/** The UBOS home page. */
export default async function Home() {
  const [groups, texts, DEMO_URL] = await Promise.all([siteGroups(), siteTexts(), demoUrl()]);
  const FAQS = shownFaqs(texts), industries = shownIndustries(texts), main = industries.filter((i) => !i.more);
  const shown = new Set(groups.flatMap((g) => g.features.map((f) => f.id)));
  const fresh = newFeatures(groups, new Date());
  return (
    <>
      <JsonLd data={[softwareSchema(groups.flatMap((g) => g.features.map((f) => f.title))), ...(FAQS.length ? [faqSchema(FAQS)] : [])]} />
      <section className="s-hero">
        <div className="s-wrap s-hero-grid">
          <div>
            <p className="s-eyebrow">Unified Business Operating System</p>
            <h1>{texts.headline || <>Every lead, call and rupee — <em>in one place.</em></>}</h1>
            <p className="s-lead">{texts.intro || INTRO}</p>
            <div className="s-hero-cta"><a href={DEMO_URL} className="s-btn big">Request a demo</a><a href="/signup" className="s-btn big ghost">Start a free trial</a></div>
            <div className="s-pills">
              {HERO_CHIPS.filter((c) => shown.has(c.id)).map((c) => <Link key={c.id} href={`/features#${c.id}`} className="s-pill"><Icon name={c.icon} className="s-ic" />{c.label}</Link>)}
            </div>
          </div>
          <div className="s-journey" aria-label="Example: one lead in UBOS">
            <div className="s-journey-head"><span className="s-dot" /><b>One lead, start to payment</b><span className="s-muted">example</span></div>
            <ol>
              {JOURNEY.map((j, i) => (
                <li key={j.t} style={{ animationDelay: `${i * 0.12}s` }}>
                  <span className="s-j-ic"><Icon name={j.icon} /></span>
                  <div><b>{j.t}</b><span>{j.s}</span></div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {fresh.length > 0 && (
        <section className="s-sec s-anchor" id="new">
          <div className="s-wrap">
            <h2 className="s-h2">New in UBOS</h2>
            <div className="s-cards">
              {fresh.map((f) => (
                <Link key={f.id} href={`/features#${f.id}`} className="s-card">
                  <span className="s-badge s-new">New</span>
                  <h3>{f.title}</h3>
                  <p>{f.text}</p>
                  <span className="s-more">Learn more →</span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {groups.map((g, gi) => (
        <section key={g.id} className={`s-sec${gi % 2 === (fresh.length ? 0 : 1) ? ' alt' : ''}`}>
          <div className="s-wrap s-chapter">
            <div className="s-chapter-title"><span className="s-num" aria-hidden="true">{String(gi + 1).padStart(2, '0')}</span><h2>{g.title}</h2></div>
            <div>
              <div className="s-cards">
                {g.features.slice(0, CARDS).map((f) => (
                  <Link key={f.id} href={`/features#${f.id}`} className="s-card">
                    <h3>{f.title}</h3>
                    <p>{f.text}</p>
                    <span className="s-more">Learn more →</span>
                  </Link>
                ))}
              </div>
              {g.features.length > CARDS && <p className="s-rest">{g.features.slice(CARDS).map((f) => <Link key={f.id} href={`/features#${f.id}`} className="s-pill">{f.title}</Link>)}</p>}
            </div>
          </div>
        </section>
      ))}

      <section className="s-sec">
        <div className="s-wrap">
          <h2 className="s-h2">Built for the way your industry sells</h2>
          <div className="s-inds">
            {(main.length ? main : industries).map((i) => <Link key={i.slug} href={`/industries/${i.slug}`} className="s-ind"><Icon name={i.icon} className="s-ic" /><b>{i.name}</b><span>{i.headline}</span></Link>)}
          </div>
          <p className="s-center"><Link href="/industries">See all {industries.length} industries →</Link></p>
        </div>
      </section>

      {FAQS.length > 0 && <section className="s-sec alt">
        <div className="s-wrap s-narrow">
          <h2 className="s-h2">Questions people ask</h2>
          <div className="s-faq">
            {FAQS.map((f) => <details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}
          </div>
        </div>
      </section>}
    </>
  );
}
