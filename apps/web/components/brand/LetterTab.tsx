'use client';

import { useEffect, useState } from 'react';
import { LETTER_STYLES, type LetterStyle } from '@ubos/shared';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { brand, draft, type KitView, type Letter } from '@/lib/brand';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { Letterhead } from './Letterhead';
import { useKitLogo } from './useCardArt';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** Letterhead: print it empty, or write a letter on it. The letter is not kept. */
export function LetterTab({ view, me, canManage, reload }: { view: KitView; me: string; canManage: boolean; reload: () => Promise<void> }) {
  const [l, setL] = useState<Letter>({ date: today(), to: '', subject: '', body: '', from: me });
  const [err, setErr] = useState('');
  useEffect(() => { const d = draft.get('letter'); if (d) setL(d); }, []);
  useEffect(() => { draft.set('letter', l); }, [l]);
  const logo = useKitLogo(view, 'color');
  const choose = async (letterStyle: LetterStyle) => { setErr(''); try { await brand('', 'PUT', { letterStyle }); await reload(); } catch (e) { setErr(errorText(e)); } };
  const area = 'w-full rounded-md border border-solid border-input bg-transparent px-3 py-2 text-base md:text-sm';
  return (
    <Card title={t('Letterhead')}>
      <Message kind="error">{err}</Message>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="grid content-start gap-3">
          {canManage && <Field label={t('Design')}><Select value={view.kit.letterStyle} onChange={(e) => choose(e.target.value as LetterStyle)} options={Object.entries(LETTER_STYLES).map(([k, v]) => [k, t(v)])} /></Field>}
          <Field label={t('Date')}><Input type="date" value={l.date} onChange={(e) => setL({ ...l, date: e.target.value })} /></Field>
          <Field label={t('To')}><textarea className={area} rows={3} maxLength={500} value={l.to} onChange={(e) => setL({ ...l, to: e.target.value })} /></Field>
          <Field label={t('Subject')}><Input maxLength={200} value={l.subject} onChange={(e) => setL({ ...l, subject: e.target.value })} /></Field>
          <Field label={t('Letter')} hint={t('One page. It is not saved in UBOS: keep the PDF.')}><textarea className={area} rows={9} maxLength={3000} value={l.body} onChange={(e) => setL({ ...l, body: e.target.value })} /></Field>
          <Field label={t('From')}><textarea className={area} rows={2} maxLength={200} value={l.from} onChange={(e) => setL({ ...l, from: e.target.value })} /></Field>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => { window.location.href = '/print/letterhead'; }}>{t('Print this letter')}</Button>
            <Button variant="outline" onClick={() => { window.location.href = '/print/letterhead?empty=1'; }}>{t('Print an empty letterhead')}</Button>
          </div>
        </div>
        <div className="max-w-md self-start shadow-md"><Letterhead kit={view.kit} entity={view.entity} logo={logo?.url ?? null} letter={l} /></div>
      </div>
    </Card>
  );
}
