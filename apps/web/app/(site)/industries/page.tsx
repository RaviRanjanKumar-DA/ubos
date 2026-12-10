import Link from 'next/link';
import { Icon } from '@/components/Icon';
import { INDUSTRIES } from '@/lib/site-content';

/** Every business category UBOS serves, with how many planned additions each has. */
export default function IndustriesPage() {
  return (
    <>
      <section className="s-page-head"><div className="s-wrap"><h1>UBOS for every kind of business</h1><p>One system shaped for your industry today, with industry packs added phase by phase.</p></div></section>
      <section className="s-sec"><div className="s-wrap"><div className="s-inds">
        {INDUSTRIES.map((i) => (
          <Link key={i.slug} href={`/industries/${i.slug}`} className="s-ind">
            <Icon name={i.icon} className="s-ic" /><b>{i.name}</b><span>{i.headline}</span>
            {!!i.soon?.length && <small className="s-soon-n">+ {i.soon.length} coming in upcoming phases</small>}
          </Link>
        ))}
      </div></div></section>
    </>
  );
}
