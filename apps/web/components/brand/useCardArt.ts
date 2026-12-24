'use client';

import { useEffect, useState } from 'react';
import type { CardPerson, LogoInk } from '@ubos/shared';
import { brand, kitLogo, svgUrl, type KitView } from '@/lib/brand';

/** The logo picture in the ink a design needs. */
export function useKitLogo(view: KitView | null, ink: LogoInk) {
  const [logo, setLogo] = useState<{ url: string; own: boolean } | null | undefined>(undefined);
  useEffect(() => { if (!view) return; let on = true; kitLogo(view, ink).then((l) => { if (on) setLogo(l); }).catch(() => { if (on) setLogo(null); }); return () => { on = false; }; }, [view, ink]);
  return logo;
}

/** QR code of the person on the card, made by the server a moment after typing stops. */
export function useCardQr(person: CardPerson | null, show: boolean) {
  const [qr, setQr] = useState('');
  const key = JSON.stringify(person);
  useEffect(() => {
    const p = JSON.parse(key) as CardPerson | null;
    if (!show || !p?.name.trim()) { setQr(''); return; }
    let on = true;
    const wait = setTimeout(() => { brand<{ svg: string }>('/card-qr', 'POST', p).then((r) => { if (on) setQr(svgUrl(r.svg)); }).catch(() => { if (on) setQr(''); }); }, 500);
    return () => { on = false; clearTimeout(wait); };
  }, [key, show]);
  return qr;
}
/** Which ink the logo needs on each side of a card style. */
export const cardInk = (style: string, side: 'front' | 'back'): LogoInk => (style === 'dark' || (style === 'band' && side === 'back') ? 'white' : 'color');
