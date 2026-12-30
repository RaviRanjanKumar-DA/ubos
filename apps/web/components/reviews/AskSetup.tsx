'use client';

import { useState } from 'react';
import { Button, Card, Field, Input, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { reviewsApi, type ReviewsView, type Say } from '@/lib/reviews';

/** Where customers write their review, when UBOS asks by itself, and the QR code for the counter. */
export function AskSetup({ d, onDone }: { d: ReviewsView; onDone: Say }) {
  const s = d.setup, [f, setF] = useState({ reviewUrl: s.reviewUrl ?? '', intro: s.intro ?? '', onTicketResolved: s.onTicketResolved, onProcessCompleted: s.onProcessCompleted, onSurvey: s.onSurvey, delayHours: String(s.delayHours) }), [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); try { await reviewsApi('', 'PUT', { ...f, delayHours: Number(f.delayHours) }); onDone({ kind: 'notice', text: t('Saved.') }); } catch (x) { onDone({ kind: 'error', text: errorText(x) }); } setBusy(false); };
  const box = (k: 'onTicketResolved' | 'onProcessCompleted' | 'onSurvey', label: string) => <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />{label}</label>;
  return (
    <Card title={t('Asking for reviews')}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex flex-col gap-4">
          <Field label={t('Your Google review link')} hint={t('In your Google Business Profile press “Ask for reviews” and copy the link. A Place ID works too.')}><Input value={f.reviewUrl} maxLength={500} placeholder="https://g.page/r/…/review" onChange={(e) => setF({ ...f, reviewUrl: e.target.value })} /></Field>
          <Field label={t('Text of the request (optional)')} hint={t('Google forbids gifts or discounts for a review, asking for 5 stars, and asking only happy customers.')}><textarea className="input" rows={3} maxLength={500} placeholder={d.askText} value={f.intro} onChange={(e) => setF({ ...f, intro: e.target.value })} /></Field>
          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="mb-1 p-0 text-sm font-medium">{t('UBOS asks by itself, by email')}</legend>
            {d.hasTickets && box('onTicketResolved', t('When a ticket is resolved'))}
            {box('onProcessCompleted', t('When after-sale work is completed'))}
            {(f.onTicketResolved || f.onProcessCompleted) && <Field label={t('How long after')}><Select className="sm:max-w-56" value={f.delayHours} onChange={(e) => setF({ ...f, delayHours: e.target.value })} options={[['0', t('Right away')], ['3', t('After 3 hours')], ['24', t('After 1 day')], ['72', t('After 3 days')], ['168', t('After 7 days')]]} /></Field>}
            {d.hasSurveys && box('onSurvey', t('Show the link after a survey is answered, whatever the stars'))}
            <p className="m-0 text-sm text-muted-foreground">{t('The same customer is asked at most once in 6 months. To ask somebody yourself, open the customer.')}</p>
          </fieldset>
          <div><Button disabled={busy} onClick={() => void save()}>{t('Save')}</Button></div>
        </div>
        {d.qr && (
          <div className="flex flex-col items-center gap-2 text-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={d.qr} alt={t('QR code of your review link')} width={180} height={180} />
            <a href={d.qr} download="google-review-qr.png">{t('Download QR')}</a>
            <span className="max-w-44 text-center text-muted-foreground">{t('Print it for the counter or the bill.')}</span>
          </div>
        )}
      </div>
    </Card>
  );
}
