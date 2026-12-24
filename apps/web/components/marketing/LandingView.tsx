'use client';

import { useEffect, useRef, useState } from 'react';
import { API_URL } from '@/lib/api';
import { startHeatmap, visitorId } from '@/lib/heatmap';
import { EnquiryForm } from './EnquiryForm';
import { LandingBlocks, type LandingBlock } from './LandingBlocks';

interface Page { organization: string; title: string; slug: string; blocks: LandingBlock[]; brandColor: string; seoTitle: string; seoDescription: string | null; variant: string; vt: string; heatmap: boolean }

/** A published landing page (no sign-in). The enquiry form sends where the visitor came from. */
export function LandingView({ org, slug }: { org: string; slug: string }) {
  const [p, setP] = useState<Page | null>(null);
  const [gone, setGone] = useState('');
  const formRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const v = visitorId();
    fetch(`${API_URL}/public/lp/${encodeURIComponent(org)}/${encodeURIComponent(slug)}${v ? `?v=${v}` : ''}`).then(async (r) => {
      if (!r.ok) return setGone('This page is not available.');
      const b = (await r.json()) as Page;
      setP(b);
      document.title = b.seoTitle;
      if (b.seoDescription) { let m = document.querySelector('meta[name="description"]'); if (!m) { m = document.createElement('meta'); m.setAttribute('name', 'description'); document.head.appendChild(m); } m.setAttribute('content', b.seoDescription); }
    }).catch(() => setGone('This page could not be loaded.'));
  }, [org, slug]);
  // 7.1: clicks and scroll depth for the heatmap, when the business has it switched on.
  useEffect(() => { if (p?.heatmap && rootRef.current) return startHeatmap(rootRef.current, org, slug, p.vt); }, [p, org, slug]);
  if (gone) return <div className="lp-shell"><div className="lp-section lp-center"><h1>Not available</h1><p>{gone}</p></div></div>;
  if (!p) return <div className="lp-shell"><div className="lp-center lp-muted">Loading…</div></div>;
  const style = { '--lp': p.brandColor } as React.CSSProperties;
  const toForm = () => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <div className="lp-shell" style={style} ref={rootRef}>
      <LandingBlocks blocks={p.blocks} onButton={toForm} form={(b) => <div ref={formRef}><EnquiryForm org={org} formSlug={b.formSlug!} lpSlug={p.slug} variant={p.variant} /></div>} />
      <footer className="lp-foot">{p.organization}</footer>
    </div>
  );
}
