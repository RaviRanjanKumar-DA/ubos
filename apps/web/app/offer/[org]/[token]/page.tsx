'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { OfferSheet } from '@/components/recruitment/OfferSheet';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { API_URL } from '@/lib/api';
import { dayText } from '@/lib/business';
import { setLanguage, t } from '@/lib/i18n';

interface View { organization: string; letter: string; validUntil: string; state: 'sent' | 'accepted' | 'declined' | 'expired'; acceptedName: string | null; answeredAt: string | null }

/** The private page where a candidate reads an offer letter and answers it. */
export default function OfferPage() {
  const { org, token } = useParams<{ org: string; token: string }>(), url = `${API_URL}/public/offer/${encodeURIComponent(org)}/${encodeURIComponent(token)}`;
  const [v, setV] = useState<View | null>(null), [gone, setGone] = useState(''), [err, setErr] = useState(''), [name, setName] = useState(''), [agree, setAgree] = useState(false), [no, setNo] = useState(false), [reason, setReason] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(() => fetch(url).then(async (r) => { const b = await r.json().catch(() => ({})); if (r.ok) setV(b); else setGone(t(b.message ?? 'This page could not be loaded')); }).catch(() => setGone(t('This page could not be loaded'))), [url]);
  useEffect(() => { if (navigator.language.toLowerCase().startsWith('hi')) setLanguage('hi'); void load(); }, [load]);
  const answer = async (body: object) => {
    setBusy(true); setErr('');
    try { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), b = await r.json().catch(() => ({})); if (r.ok) await load(); else setErr(t(b.message ?? 'Could not send. Please try again.')); } catch { setErr(t('Could not send. Please try again.')); }
    setBusy(false);
  };
  if (gone) return <main className="mx-auto max-w-xl px-4 py-10"><Card title={t('Offer letter')}><p className="m-0">{gone}</p></Card></main>;
  if (!v) return null;
  return (
    <main className="ct-shell">
      <div className="ct-top no-print"><b>{t('Your offer letter')}</b><Button size="sm" variant="outline" onClick={() => window.print()}>{t('Print or save as PDF')}</Button></div>
      {v.state === 'accepted' && <div className="ct-banner no-print"><Message>{t('You accepted this offer. {name} will contact you about your first day.', { name: v.organization })}</Message></div>}
      {v.state === 'declined' && <div className="ct-banner no-print"><Message>{t('You declined this offer. Thank you for telling us.')}</Message></div>}
      {v.state === 'expired' && <div className="ct-banner no-print"><Message kind="error">{t('The last day to answer has passed. Please contact {name}.', { name: v.organization })}</Message></div>}
      <OfferSheet organization={v.organization} letter={v.letter} acceptedName={v.acceptedName} answeredAt={v.answeredAt} />
      {v.state === 'sent' && (
        <div className="ct-banner no-print">
          <Card title={t('Your answer, until {date}', { date: dayText(v.validUntil) })}>
            <Message kind="error">{err}</Message>
            {!no ? (
              <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void answer({ answer: 'accept', name, agree }); }}>
                <Field label={t('Type your full name')}><Input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />{t('I have read the letter and accept the offer.')}</label>
                <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy}>{t('Accept the offer')}</Button><Button variant="ghost" onClick={() => setNo(true)}>{t('I do not want it')}</Button></div>
              </form>
            ) : (
              <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void answer({ answer: 'decline', ...(reason ? { reason } : {}) }); }}>
                <Field label={t('Would you like to tell us why? (if you want)')}><textarea className="input" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
                <div className="flex flex-wrap gap-2"><Button type="submit" variant="danger" disabled={busy}>{t('Decline the offer')}</Button><Button variant="ghost" onClick={() => setNo(false)}>{t('Back')}</Button></div>
              </form>
            )}
          </Card>
        </div>
      )}
    </main>
  );
}
