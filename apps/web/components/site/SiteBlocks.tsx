import type { ReactNode } from 'react';
import { inkOn, pictureSrc, siteBlockDef, videoEmbed, whatsappLink, type SiteBlock, type SiteInfo, type SiteItem, type SiteView } from '@ubos/shared';
import { PUBLIC_API } from '@/lib/public-api';

/** Words the site itself adds, in the language of the site. */
export const SITE_TEXT = {
  en: { call: 'Call', whatsapp: 'WhatsApp', email: 'Email', address: 'Address', hours: 'Open', map: 'See on the map', menu: 'Menu', more: 'More' },
  hi: { call: 'फ़ोन करें', whatsapp: 'WhatsApp', email: 'Email', address: 'पता', hours: 'समय', map: 'नक्शे पर देखें', menu: 'मेन्यू', more: 'और जानें' },
} as const;
type Site = Pick<SiteView, 'name' | 'color' | 'language' | 'info'>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const tel = (n: string) => `tel:${n.replace(/[^\d+]/g, '')}`;
/** Pages of the site open under `base`; everything else opens as it is, in a new tab. */
const hrefOf = (link: string, base: string) => (link.startsWith('/') ? `${base}${link === '/' ? '' : link}` || '/' : link);
export function SiteLink({ to, base, className, children, style }: { to: string; base: string; className?: string; children: ReactNode; style?: React.CSSProperties }) {
  return <a href={hrefOf(to, base)} className={className} style={style} {...(to.startsWith('https:') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>;
}
const Picture = ({ v, alt, className }: { v: unknown; alt: string; className: string }) => (str(v)
  // eslint-disable-next-line @next/next/no-img-element
  ? <img src={pictureSrc(str(v), PUBLIC_API)} alt={alt} loading="lazy" decoding="async" className={className} /> : null);
const BTN = 'inline-block rounded-lg px-6 py-3 font-semibold no-underline';

/** The blocks of a website page. Used by the live site and by the editor's preview. */
export function SiteBlocks({ blocks, site, base, form }: { blocks: SiteBlock[]; site: Site; base: string; form: (slug: string) => ReactNode }) {
  const fill = { background: site.color, color: inkOn(site.color) };
  return <>{blocks.map((b, i) => <Block key={i} b={b} first={i === 0} site={site} base={base} form={form} fill={fill} />)}</>;
}

function Block({ b, first, site, base, form, fill }: { b: SiteBlock; first: boolean; site: Site; base: string; form: (slug: string) => ReactNode; fill: { background: string; color: string } }) {
  if (!siteBlockDef(b.type)) return null;
  const items: SiteItem[] = b.items ?? [];
  const Title = first ? 'h1' : 'h2';
  const heading = str(b.title) && <Title className="m-0 mb-6 text-2xl font-bold md:text-3xl">{str(b.title)}</Title>;
  const wrap = (node: ReactNode, narrow = false) => <section className={`mx-auto w-full px-5 py-10 md:py-14 ${narrow ? 'max-w-3xl' : 'max-w-6xl'}`}>{heading}{node}</section>;
  const text = SITE_TEXT[site.language];
  switch (b.type) {
    case 'hero': {
      const image = pictureSrc(str(b.image), PUBLIC_API);
      return (
        <header className="bg-cover bg-center" style={image ? { ...fill, color: '#ffffff', backgroundImage: `linear-gradient(rgba(0,0,0,.55), rgba(0,0,0,.55)), url("${encodeURI(image)}")` } : fill}>
          <div className="mx-auto max-w-4xl px-5 py-16 text-center md:py-28">
            <h1 className="m-0 text-3xl font-extrabold leading-tight text-inherit md:text-5xl">{str(b.headline)}</h1>
            {str(b.sub) && <p className="mx-auto mb-0 mt-4 max-w-2xl whitespace-pre-line text-lg">{str(b.sub)}</p>}
            {str(b.button) && str(b.link) && <SiteLink to={str(b.link)} base={base} className={`${BTN} mt-8 bg-white text-neutral-900`}>{str(b.button)}</SiteLink>}
          </div>
        </header>
      );
    }
    case 'text': return wrap(
      <div className={str(b.image) ? 'grid gap-8 md:grid-cols-2 md:items-center' : ''}>
        <p className="m-0 whitespace-pre-line text-base leading-relaxed md:text-lg">{str(b.text)}</p>
        <Picture v={b.image} alt={str(b.title)} className="w-full rounded-xl object-cover" />
      </div>, !str(b.image));
    case 'cards': return wrap(
      <ul className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((x, i) => (
          <li key={i} className="flex flex-col overflow-hidden rounded-xl border border-solid border-neutral-200 bg-white">
            <Picture v={x.image} alt={x.title ?? ''} className="aspect-[4/3] w-full object-cover" />
            <div className="flex flex-1 flex-col gap-2 p-5">
              <b className="text-lg">{x.title}</b>
              {x.text && <p className="m-0 whitespace-pre-line text-neutral-700">{x.text}</p>}
              {x.price && <b>{x.price}</b>}
              {x.link && <SiteLink to={x.link} base={base} className="mt-auto font-semibold text-inherit underline">{text.more}<span className="sr-only">: {x.title}</span></SiteLink>}
            </div>
          </li>
        ))}
      </ul>);
    case 'bullets': return wrap(
      <ul className="m-0 grid list-none gap-3 p-0">
        {items.map((x, i) => <li key={i} className="flex gap-3 text-base md:text-lg"><span aria-hidden className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-sm" style={fill}>✓</span><span>{x.text}</span></li>)}
      </ul>, true);
    case 'gallery': return wrap(
      <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 md:grid-cols-3">{items.map((x, i) => <li key={i}><Picture v={x.image} alt={x.alt ?? ''} className="aspect-square w-full rounded-lg object-cover" /></li>)}</ul>);
    case 'quotes': return wrap(
      <ul className="m-0 grid list-none gap-5 p-0 md:grid-cols-2">
        {items.map((x, i) => <li key={i} className="rounded-xl bg-neutral-100 p-6"><blockquote className="m-0 whitespace-pre-line">“{x.quote}”</blockquote><p className="m-0 mt-3 text-sm font-semibold">{x.author}</p></li>)}
      </ul>);
    case 'faq': return wrap(
      <div className="grid gap-3">{items.map((x, i) => <details key={i} className="rounded-lg border border-solid border-neutral-200 bg-white p-4"><summary className="cursor-pointer font-semibold">{x.q}</summary><p className="m-0 mt-3 whitespace-pre-line text-neutral-700">{x.a}</p></details>)}</div>, true);
    case 'video': {
      const src = videoEmbed(str(b.url));
      return src && wrap(<iframe src={src} title={str(b.title) || site.name} className="aspect-video w-full rounded-xl border-0" loading="lazy" allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen />, true);
    }
    case 'form': return wrap(form(str(b.formSlug)), true);
    case 'contact': return wrap(<Contact info={site.info} text={str(b.text)} words={text} />, true);
    case 'button': return wrap(<p className="m-0 text-center"><SiteLink to={str(b.link)} base={base} className={BTN} style={fill}>{str(b.label)}</SiteLink></p>);
  }
}

function Contact({ info, text, words }: { info: SiteInfo; text: string; words: (typeof SITE_TEXT)['en' | 'hi'] }) {
  const wa = whatsappLink(info.whatsapp);
  const rows: [string, ReactNode][] = [];
  if (info.phone) rows.push([words.call, <a key="p" className="text-inherit" href={tel(info.phone)}>{info.phone}</a>]);
  if (wa) rows.push([words.whatsapp, <a key="w" className="text-inherit" href={wa} target="_blank" rel="noopener noreferrer">{info.whatsapp}</a>]);
  if (info.email) rows.push([words.email, <a key="e" className="break-all text-inherit" href={`mailto:${info.email}`}>{info.email}</a>]);
  if (info.address) rows.push([words.address, <span key="a" className="whitespace-pre-line">{info.address}{info.mapUrl && <><br /><a className="text-inherit" href={info.mapUrl} target="_blank" rel="noopener noreferrer">{words.map}</a></>}</span>]);
  if (info.hours) rows.push([words.hours, info.hours]);
  return (
    <>
      {text && <p className="m-0 mb-5 whitespace-pre-line">{text}</p>}
      <dl className="m-0 grid gap-4 sm:grid-cols-2">{rows.map(([k, v]) => <div key={k}><dt className="text-sm text-neutral-600">{k}</dt><dd className="m-0 text-lg">{v}</dd></div>)}</dl>
    </>
  );
}
