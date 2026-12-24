'use client';

import type { CSSProperties, ReactNode } from 'react';
import type { CardPerson } from '@ubos/shared';
import type { Kit } from '@/lib/brand';
import { t } from '@/lib/i18n';

export const CARD_MM = { width: 89, height: 51, bleed: 3 } as const;
/** Millimetres on the card: everything follows the card's width, so screen and paper look the same. */
const mm = (n: number) => `calc(${n} * var(--mm))`;
export interface CardArt { kit: Kit; person: CardPerson; logo: { url: string; own: boolean } | null; qr: string }

/** One side of a visiting card, 89 × 51 mm. `bleed` adds 3 mm of colour around it for a printing press to cut. */
export function VisitingCard({ art, side, bleed = false }: { art: CardArt; side: 'front' | 'back'; bleed?: boolean }) {
  const { kit, person, logo, qr } = art;
  const b = bleed ? CARD_MM.bleed : 0;
  const full = kit.cardStyle === 'dark' || side === 'back' && kit.cardStyle === 'band';
  const ink = full ? '#ffffff' : '#1f2937';
  const outer = { aspectRatio: `${CARD_MM.width + b * 2} / ${CARD_MM.height + b * 2}`, containerType: 'inline-size' } as CSSProperties;
  const page = { '--mm': `calc(100cqw / ${CARD_MM.width + b * 2})`, background: full ? kit.color : '#ffffff', color: ink } as CSSProperties;
  // An uploaded logo has unknown colours, so on a coloured card it stands on white.
  const picture = (h: number, w: number): ReactNode => logo
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={logo.url} alt="" style={{ maxHeight: mm(h), maxWidth: mm(w), ...(full && logo.own ? { background: '#fff', padding: mm(1.5), borderRadius: mm(1) } : {}) }} className="object-contain" />
    : <b style={{ fontSize: mm(5.5), lineHeight: 1.1 }}>{kit.name}</b>;
  const c = kit.contact;
  const lines = [person.phone, person.email, c.website, c.address].filter(Boolean);
  return (
    <div className="w-full overflow-hidden [print-color-adjust:exact]" style={outer}>
      <div className="relative h-full w-full overflow-hidden" style={page}>
        {side === 'front' && kit.cardStyle === 'band' && <div className="absolute inset-y-0 left-0" style={{ width: mm(4 + b), background: kit.color }} />}
        {side === 'front' && kit.cardStyle === 'clean' && <div className="absolute inset-x-0 bottom-0" style={{ height: mm(2 + b), background: kit.color }} />}
        <div className="absolute flex" style={{ inset: mm(b), padding: `${mm(5)} ${mm(5)} ${mm(5)} ${mm(side === 'front' && kit.cardStyle === 'band' ? 9 : 5)}` }}>
          {side === 'back' ? (
            <div className="flex w-full flex-col items-center justify-center text-center" style={{ gap: mm(2) }}>
              {picture(24, 66)}
              {!kit.spec && kit.tagline && <span style={{ fontSize: mm(2.8) }}>{kit.tagline}</span>}
            </div>
          ) : (
            <div className="flex w-full flex-col justify-between">
              <div className="flex items-start justify-between" style={{ gap: mm(3) }}>
                <div className="min-w-0">
                  <div className="font-bold break-words" style={{ fontSize: mm(person.name.length > 24 ? 3.8 : 5), lineHeight: 1.15, color: full ? '#ffffff' : kit.color }}>{person.name || t('Your name')}</div>
                  {person.title && <div style={{ fontSize: mm(2.8), marginTop: mm(0.8) }}>{person.title}</div>}
                </div>
                <div className="flex shrink-0 justify-end">{picture(11, 32)}</div>
              </div>
              <div className="flex items-end justify-between" style={{ gap: mm(3) }}>
                <div className="flex min-w-0 flex-col" style={{ fontSize: mm(2.5), lineHeight: 1.35, gap: mm(0.4) }}>
                  {lines.map((l) => <span key={l} className="break-words whitespace-pre-line">{l}</span>)}
                  {c.gstin && <span>GSTIN {c.gstin}</span>}
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {qr && <img src={qr} alt={t('QR code to save this contact')} className="shrink-0 bg-white" style={{ width: mm(20), height: mm(20), padding: mm(1.4) }} />}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
