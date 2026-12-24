'use client';

import type { CSSProperties } from 'react';
import { letterheadNote, regNoLabel } from '@ubos/shared';
import type { Kit, Letter } from '@/lib/brand';

const mm = (n: number) => `calc(${n} * var(--mm))`;
const day = (d: string) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }) : '');

/** One A4 letterhead, empty or with a letter on it. */
export function Letterhead({ kit, entity, logo, letter }: { kit: Kit; entity: string | null; logo: string | null; letter: Letter | null }) {
  const c = kit.contact;
  const page = { '--mm': 'calc(100cqw / 210)', padding: `${mm(14)} ${mm(18)} ${mm(12)} ${mm(kit.letterStyle === 'side' ? 24 : 18)}` } as CSSProperties;
  const ids = [c.regNo && `${regNoLabel(entity)}: ${c.regNo}`, c.gstin && `GSTIN: ${c.gstin}`].filter(Boolean).join('  ·  ');
  const reach = [c.phone, c.email, c.website].filter(Boolean).join('  ·  ');
  return (
    // Printed just under A4 height: at the full 297 mm, rounding adds an empty second page.
    <div className="aspect-[210/297] w-full overflow-hidden bg-white text-neutral-900 [container-type:inline-size] [print-color-adjust:exact] print:aspect-auto print:h-[296mm]">
      <div className="relative flex h-full flex-col" style={page}>
        {kit.letterStyle === 'band' && <div className="absolute inset-x-0 top-0" style={{ height: mm(6), background: kit.color }} />}
        {kit.letterStyle === 'side' && <div className="absolute inset-y-0 left-0" style={{ width: mm(8), background: kit.color }} />}
        <header className="flex items-center justify-between" style={{ gap: mm(8), paddingBottom: mm(5), ...(kit.letterStyle === 'line' ? { borderBottom: `${mm(0.6)} solid ${kit.color}` } : {}) }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img src={logo} alt="" className="object-contain" style={{ maxHeight: mm(22), maxWidth: mm(75) }} /> : <b style={{ fontSize: mm(8), color: kit.color }}>{kit.name}</b>}
          <div className="text-right" style={{ fontSize: mm(3), lineHeight: 1.45 }}>{c.legalName && <b style={{ fontSize: mm(3.6) }}>{c.legalName}</b>}<div className="whitespace-pre-line" style={{ maxWidth: mm(80) }}>{c.address}</div></div>
        </header>
        <main className="min-h-0 flex-1 overflow-hidden whitespace-pre-line" style={{ fontSize: mm(4), lineHeight: 1.5, paddingTop: mm(8) }}>
          {letter && (
            <>
              {letter.date && <div className="text-right">{day(letter.date)}</div>}
              {letter.to && <div style={{ marginTop: mm(4) }}>{`To,\n${letter.to}`}</div>}
              {letter.subject && <div className="font-bold" style={{ marginTop: mm(6) }}>Subject: {letter.subject}</div>}
              <div style={{ marginTop: mm(6) }}>{letter.body}</div>
              {letter.from && <div style={{ marginTop: mm(16) }}>{letter.from}</div>}
            </>
          )}
        </main>
        <footer className="text-center text-neutral-600" style={{ fontSize: mm(2.8), lineHeight: 1.5, paddingTop: mm(3), borderTop: `${mm(0.3)} solid ${kit.accent}` }}>
          {reach && <div>{reach}</div>}
          {ids && <div>{ids}</div>}
          {letterheadNote(entity) && <div>{letterheadNote(entity)}</div>}
        </footer>
      </div>
    </div>
  );
}
