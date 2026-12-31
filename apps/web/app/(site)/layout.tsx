import Link from 'next/link';
import './site.css';
import { Icon } from '@/components/Icon';
import { shownIndustries } from '@ubos/shared';
import { demoUrl, siteGroups, siteTexts } from '@/lib/site-features';
import { JsonLd } from '@/components/JsonLd';
import { orgSchema, websiteSchema } from '@/lib/seo';
import { LogoMark } from '@/components/Logo';
import { SiteVisit } from '@/components/SiteVisit';
import { GoogleTag } from '@/components/GoogleTag';

/** The public website: header with Features and Industries menus, and the footer. Sign-in lives on the app address. */
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const [groups, texts, DEMO_URL] = await Promise.all([siteGroups(), siteTexts(), demoUrl()]);
  const industries = shownIndustries(texts), main = industries.filter((i) => !i.more), more = industries.filter((i) => i.more);
  return (
    <div className="s-root">
      <GoogleTag />
      <JsonLd data={[orgSchema(), websiteSchema()]} />
      <SiteVisit />
      {texts.notice && <p className="s-notice">{texts.noticeUrl ? <a href={texts.noticeUrl}>{texts.notice}</a> : texts.notice}</p>}
      <header className="s-head">
        <div className="s-wrap s-head-in">
          <Link href="/" className="s-logo" aria-label="UBOS home"><LogoMark tone="light" size={36} className="logo" /> <span className="ubos-word">UBOS</span></Link>
          <input type="checkbox" id="s-menu" className="s-menu-toggle" aria-label="Open menu" />
          <label htmlFor="s-menu" className="s-burger" aria-hidden="true"><Icon name="menu" /></label>
          <nav className="s-nav" aria-label="Main">
            <div className="s-drop">
              <button type="button" className="s-nav-link">Features <span aria-hidden="true">▾</span></button>
              <div className="s-menu">
                {groups.map((g) => <Link key={g.id} href={`/features#group-${g.id}`}>{g.title}</Link>)}
                <Link href="/features" className="s-menu-all">See all features</Link>
              </div>
            </div>
            <Link href="/pricing" className="s-nav-link">Pricing</Link>
            <div className="s-drop">
              <button type="button" className="s-nav-link">Industries <span aria-hidden="true">▾</span></button>
              <div className="s-menu s-menu-right">
                {main.map((i) => <Link key={i.slug} href={`/industries/${i.slug}`}><Icon name={i.icon} className="s-ic" /> {i.name}</Link>)}
                {more.length > 0 && <div className="s-more-drop">
                  <Link href="/industries" className="s-more-btn">More <span aria-hidden="true">›</span></Link>
                  <div className="s-submenu">
                    {more.map((i) => <Link key={i.slug} href={`/industries/${i.slug}`}><Icon name={i.icon} className="s-ic" /> {i.name}</Link>)}
                  </div>
                </div>}
              </div>
            </div>
            <a href="/login" className="s-nav-link">Login</a>
            <a href={DEMO_URL} className="s-btn">Request a demo</a>
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <section className="s-try">
        <div className="s-try-card"><h2>Try it now!</h2><a href={DEMO_URL} className="s-btn">Request a demo</a><a href="/signup" className="s-btn ghost">Start a free trial</a></div>
      </section>
      <footer className="s-foot">
        <div className="s-wrap s-foot-grid">
          <div><h3>UBOS</h3><p>One system to start and run your business: leads, calls, WhatsApp, billing and GST, shop and online store, courses, HR and reports.</p><a href={DEMO_URL} className="s-btn">Request a demo</a></div>
          <div><h3>Features</h3>{groups.map((g) => <Link key={g.id} href={`/features#group-${g.id}`}>{g.title}</Link>)}</div>
          <div><h3>Industries</h3>{main.map((i) => <Link key={i.slug} href={`/industries/${i.slug}`}>{i.name}</Link>)}<Link href="/industries">All industries →</Link></div>
          <div><h3>Resources</h3><Link href="/pricing">Pricing</Link><Link href="/features">All features</Link><a href="/signup">Start a free trial</a><a href="/login">Login</a></div>
          <div><h3>Legal</h3><Link href="/legal/terms">Terms of Service</Link><Link href="/legal/privacy">Privacy Policy</Link><Link href="/legal/disclaimer">Disclaimer</Link><Link href="/legal/refunds">Refund and Cancellation</Link></div>
        </div>
        <div className="s-wrap s-copy">© {new Date().getFullYear()} UBOS. All rights reserved.</div>
      </footer>
    </div>
  );
}
