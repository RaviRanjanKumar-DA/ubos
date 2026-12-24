'use client';

import { useEffect, useState } from 'react';
import { CARD_STYLES, type CardPerson, type CardStyle } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { brand, draft, type KitView } from '@/lib/brand';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { cardInk, useCardQr, useKitLogo } from './useCardArt';
import { VisitingCard } from './VisitingCard';

/** Visiting card for anyone in the team: type the person, choose a design, print. */
export function CardTab({ view, me, canManage, reload }: { view: KitView; me: CardPerson; canManage: boolean; reload: () => Promise<void> }) {
  const [p, setP] = useState<CardPerson>(me);
  const [err, setErr] = useState('');
  useEffect(() => { const d = draft.get('card'); if (d) setP(d); }, []);
  useEffect(() => { draft.set('card', p); }, [p]);
  const style = view.kit.cardStyle;
  const front = useKitLogo(view, cardInk(style, 'front')), back = useKitLogo(view, cardInk(style, 'back'));
  const qr = useCardQr(p, true);
  const choose = async (cardStyle: CardStyle) => { setErr(''); try { await brand('', 'PUT', { cardStyle }); await reload(); } catch (e) { setErr(errorText(e)); } };
  const field = (k: keyof CardPerson, label: string, max: number) => <Field label={t(label)}><Input maxLength={max} value={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.value })} /></Field>;
  const print = (paper: string) => `/print/visiting-card?paper=${paper}`;
  return (
    <Card title={t('Visiting card')}>
      <Message kind="error">{err}</Message>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="grid content-start gap-3">
          {field('name', 'Name', 80)}{field('title', 'Post, for example Founder', 80)}{field('phone', 'Phone', 30)}{field('email', 'Email', 160)}
          {canManage && <Field label={t('Design')}><Select value={style} onChange={(e) => choose(e.target.value as CardStyle)} options={Object.entries(CARD_STYLES).map(([k, v]) => [k, t(v)])} /></Field>}
        </div>
        <div className="flex max-w-md flex-col gap-3">
          <div className="rounded-sm shadow-md"><VisitingCard side="front" art={{ kit: view.kit, person: p, logo: front ?? null, qr }} /></div>
          <div className="rounded-sm shadow-md"><VisitingCard side="back" art={{ kit: view.kit, person: p, logo: back ?? null, qr: '' }} /></div>
          <p className="m-0 text-xs text-muted-foreground">{t('Scan the QR code to save the contact in a phone. Try it once before you print many.')}</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!p.name.trim()} onClick={() => { window.location.href = print('a4'); }}>{t('Print 10 on A4')}</Button>
            <Button variant="outline" disabled={!p.name.trim()} onClick={() => { window.location.href = print('press'); }}>{t('PDF for a printing press')}</Button>
          </div>
        </div>
      </div>
    </Card>
  );
}
