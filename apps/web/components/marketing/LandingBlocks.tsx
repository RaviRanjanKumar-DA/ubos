'use client';

import type { ReactNode } from 'react';

export type LandingBlock = { type: string; headline?: string; sub?: string; image?: string; button?: string; text?: string; items?: string[]; url?: string; alt?: string; quote?: string; author?: string; formSlug?: string; label?: string };

/**
 * The blocks of a landing page, drawn the same way on the live page and under the heatmap. Each block carries
 * data-lp-block="<index>" so clicks can be placed inside it. `form` draws the enquiry form block; `overlay` draws
 * something on top of each block (the heatmap).
 */
export function LandingBlocks({ blocks, form, onButton, overlay }: { blocks: LandingBlock[]; form: (b: LandingBlock, i: number) => ReactNode; onButton?: () => void; overlay?: (i: number) => ReactNode }) {
  const hasForm = blocks.some((x) => x.type === 'form');
  return (
    <>
      {blocks.map((b, i) => {
        const o = overlay?.(i);
        const wrap = (node: ReactNode) => <div key={i} data-lp-block={i} className="relative">{node}{o}</div>;
        if (b.type === 'hero') return wrap(
          <header className="lp-hero" style={b.image ? { backgroundImage: `linear-gradient(rgba(20,16,40,.55), rgba(20,16,40,.55)), url("${encodeURI(b.image)}")` } : undefined}>
            <div className="lp-section"><h1>{b.headline}</h1>{b.sub && <p>{b.sub}</p>}{b.button && hasForm && <button type="button" className="lp-btn" onClick={onButton}>{b.button}</button>}</div>
          </header>,
        );
        if (b.type === 'text') return wrap(<section className="lp-section"><p className="lp-text">{b.text}</p></section>);
        if (b.type === 'bullets') return wrap(<section className="lp-section"><ul className="lp-bullets">{(b.items ?? []).map((x, j) => <li key={j}>{x}</li>)}</ul></section>);
        if (b.type === 'image') return wrap(<section className="lp-section"><img loading="lazy" decoding="async" className="lp-img" src={b.url} alt={b.alt ?? ''} /></section>);
        if (b.type === 'testimonial') return wrap(<section className="lp-section"><blockquote className="lp-quote">“{b.quote}”<cite>— {b.author}</cite></blockquote></section>);
        if (b.type === 'button') return wrap(<section className="lp-section lp-center"><a className="lp-btn" href={b.url} rel="noopener">{b.label}</a></section>);
        if (b.type === 'form') return wrap(<section className="lp-section">{form(b, i)}</section>);
        return null;
      })}
    </>
  );
}
