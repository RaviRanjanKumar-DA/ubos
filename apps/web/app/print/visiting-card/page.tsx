'use client';

import { useEffect, useState } from 'react';
import type { CardPerson } from '@ubos/shared';
import { PrintBar } from '@/components/brand/PrintBar';
import { cardInk, useCardQr, useKitLogo } from '@/components/brand/useCardArt';
import { CARD_MM, VisitingCard } from '@/components/brand/VisitingCard';
import { Message } from '@/components/ui';
import { brand, draft, type KitView } from '@/lib/brand';

const BACK = '/app/brand-kit?tab=card';
const W = CARD_MM.width + CARD_MM.bleed * 2, H = CARD_MM.height + CARD_MM.bleed * 2;

/** Visiting cards for printing: 10 on an A4 sheet, or one card with cutting room for a printing press. */
export default function VisitingCardPrint() {
  const [view, setView] = useState<KitView | null>(null);
  const [person, setPerson] = useState<CardPerson | null>(null);
  const [press, setPress] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    setPress(new URLSearchParams(window.location.search).get('paper') === 'press');
    const p = draft.get('card');
    if (p?.name) setPerson(p); else setErr('Fill in the card first.');
    brand<KitView>().then(setView).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load the card'));
  }, []);
  const style = view?.kit.cardStyle ?? 'clean';
  const front = useKitLogo(view, cardInk(style, 'front')), back = useKitLogo(view, cardInk(style, 'back'));
  const qr = useCardQr(person, true);
  const ready = !!view && !!person && front !== undefined && back !== undefined && !!qr;
  const side = (s: 'front' | 'back', bleed = false) => <VisitingCard side={s} bleed={bleed} art={{ kit: view!.kit, person: person!, logo: (s === 'front' ? front : back) ?? null, qr: s === 'front' ? qr : '' }} />;
  return (
    <div className="min-h-screen bg-secondary p-6 print:min-h-0 print:bg-white print:p-0">
      <style>{`@page { size: ${press ? `${W}mm ${H}mm` : 'A4 portrait'}; margin: 0; }`}</style>
      <PrintBar back={BACK} ready={ready} note={press ? 'Save as PDF and send it to the press. Card size 89 × 51 mm, with 3 mm extra on every side for cutting. Page 1 is the front, page 2 the back.' : 'Use thick paper, 100% scale and no margins. Print page 1, turn the sheet over on its long side and print page 2.'} />
      <Message kind="error">{err}</Message>
      {ready && (['front', 'back'] as const).map((s) => press ? (
        <div key={s} className="mx-auto mb-4 overflow-hidden break-after-page last:break-after-auto print:mb-0" style={{ width: `${W}mm`, height: `${H - 0.2}mm` }}>{side(s, true)}</div>
      ) : (
        <div key={s} className="mx-auto mb-4 flex h-[296mm] w-[210mm] items-center justify-center overflow-hidden bg-white break-after-page last:break-after-auto print:mb-0">
          <div className="grid grid-cols-2 gap-0" style={{ width: `${CARD_MM.width * 2}mm` }}>
            {Array.from({ length: 10 }, (_, i) => <div key={i} className="outline-[0.1mm] outline-dashed outline-neutral-300">{side(s)}</div>)}
          </div>
        </div>
      ))}
    </div>
  );
}
