import type { ReactNode } from 'react';
import { SITE_SOCIALS, pictureSrc, whatsappLink, type SiteSocial, type SiteView } from '@ubos/shared';
import { PUBLIC_API } from '@/lib/public-api';
import { shopSay } from '@/lib/shop';
import { SITE_TEXT, SiteLink } from './SiteBlocks';

type Site = Pick<SiteView, 'name' | 'color' | 'language' | 'info' | 'pages'>;

/** Name or logo, menu, the page, and the footer. The menu on phones is a plain <details>, so it needs no script. */
export function SiteShell({ site, base, current, shop = false, children }: { site: Site; base: string; current: string; shop?: boolean; children: ReactNode }) {
  const words = SITE_TEXT[site.language];
  const menu = [...site.pages.filter((p) => p.inMenu), ...(shop ? [{ slug: 'shop', title: shopSay(site.language)('Shop') }] : [])];
  const link = (p: (typeof menu)[number], cls: string) => <SiteLink key={p.slug} to={`/${p.slug}`} base={base} className={`${cls} text-neutral-900 no-underline hover:underline ${p.slug === current ? 'font-bold' : ''}`}>{p.title}</SiteLink>;
  const socials = (Object.entries(site.info.socials) as [SiteSocial, string][]).filter(([, v]) => v);
  const wa = whatsappLink(site.info.whatsapp);
  return (
    <div lang={site.language} className="flex min-h-screen flex-col bg-white text-neutral-900">
      <div className="sticky top-0 z-10 border-0 border-b border-solid border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <SiteLink to="/" base={base} className="text-xl font-bold text-neutral-900 no-underline">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {site.info.logo ? <img src={pictureSrc(site.info.logo, PUBLIC_API)} alt={site.name} className="block h-11 max-w-[200px] object-contain" /> : site.name}
          </SiteLink>
          {menu.length > 1 && (
            <>
              <nav aria-label={words.menu} className="hidden flex-wrap justify-end gap-x-6 gap-y-1 md:flex">{menu.map((p) => link(p, ''))}</nav>
              <details className="relative md:hidden">
                <summary className="cursor-pointer list-none rounded-md border border-solid border-neutral-300 px-3 py-2">{words.menu}</summary>
                <nav aria-label={words.menu} className="absolute right-0 mt-2 flex w-56 flex-col rounded-lg border border-solid border-neutral-200 bg-white p-2 shadow-lg">{menu.map((p) => link(p, 'rounded px-3 py-2'))}</nav>
              </details>
            </>
          )}
        </div>
      </div>
      <main className="flex-1">{children}</main>
      <footer className="bg-neutral-900 px-5 py-8 text-center text-sm text-neutral-300">
        {!!socials.length && <p className="m-0 mb-3 flex flex-wrap justify-center gap-4">{socials.map(([k, v]) => <a key={k} href={v} target="_blank" rel="noopener noreferrer" className="text-neutral-100">{SITE_SOCIALS[k]}</a>)}</p>}
        {site.info.footer && <p className="m-0 mb-2 whitespace-pre-line">{site.info.footer}</p>}
        <p className="m-0">© {new Date().getFullYear()} {site.name}</p>
      </footer>
      {wa && <a href={wa} target="_blank" rel="noopener noreferrer" className="fixed bottom-5 right-5 rounded-full bg-[#0b7a3e] px-5 py-3 font-semibold text-white no-underline shadow-lg">WhatsApp</a>}
    </div>
  );
}
