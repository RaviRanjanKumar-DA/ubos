'use client';

import { useEffect, useState } from 'react';
import { Letterhead } from '@/components/brand/Letterhead';
import { PrintBar } from '@/components/brand/PrintBar';
import { useKitLogo } from '@/components/brand/useCardArt';
import { Message } from '@/components/ui';
import { brand, draft, type KitView, type Letter } from '@/lib/brand';

/** The letterhead on A4, with the letter just written or empty. */
export default function LetterheadPrint() {
  const [view, setView] = useState<KitView | null>(null);
  const [letter, setLetter] = useState<Letter | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('empty') !== '1') setLetter(draft.get('letter'));
    brand<KitView>().then(setView).catch((e) => setErr(e instanceof Error ? e.message : 'Could not load the letterhead'));
  }, []);
  const logo = useKitLogo(view, 'color');
  return (
    <div className="min-h-screen bg-secondary p-6 print:min-h-0 print:bg-white print:p-0">
      <style>{'@page { size: A4 portrait; margin: 0; }'}</style>
      <PrintBar back="/app/brand-kit?tab=letter" ready={!!view && logo !== undefined} note="Use 100% scale and no margins." />
      <Message kind="error">{err}</Message>
      {view && logo !== undefined && <div className="mx-auto max-w-3xl print:max-w-none"><Letterhead kit={view.kit} entity={view.entity} logo={logo?.url ?? null} letter={letter} /></div>}
    </div>
  );
}
