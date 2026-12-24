'use client';

import { useEffect, useRef, useState } from 'react';
import { SETUP_PARTNER_KINDS } from '@ubos/shared';
import { Button, Field, Input, Message } from '@/components/ui';
import type { Paper } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { payService, services, type Offer } from '@/lib/services';

/** Who does it and what it costs, before anything is asked from the customer. */
export function OfferFacts({ o }: { o: Offer }) {
  return (
    <>
      <p className="m-0 text-sm">{o.partner ?? t(SETUP_PARTNER_KINDS[o.partnerKind])}{o.city && `, ${o.city}`} · {t('about {n} days', { n: o.days })}</p>
      {o.details && <p className="m-0 whitespace-pre-line text-sm text-muted-foreground">{o.details}</p>}
      {o.papers && <p className="m-0 text-sm text-muted-foreground">{t('Papers')}: {o.papers}</p>}
      <p className="m-0 text-sm">{t('Partner’s fee')}: <b>{inr(o.feePaise)}</b> {t('(you pay the partner)')}</p>
      {o.payUbosPaise > 0 && <p className="m-0 text-sm">{t('UBOS service charge')}: <b>{inr(o.payUbosPaise)}</b> {t('with GST (you pay UBOS)')}</p>}
    </>
  );
}

/** Orders one service: contact details, papers from the locker to share, consent, then the service charge. */
export function OrderForm({ offer, onlinePay, papers, contact, onDone, onClose }: { offer: Offer; onlinePay: boolean; papers: Paper[]; contact: { name: string; mobile: string }; onDone: (number: string) => void; onClose: () => void }) {
  const [f, setF] = useState({ contactName: contact.name, contactMobile: contact.mobile, note: '', documentIds: [] as string[], agree: false });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }); }, []);
  const toggle = (id: string) => setF({ ...f, documentIds: f.documentIds.includes(id) ? f.documentIds.filter((x) => x !== id) : [...f.documentIds, id] });
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await services<{ id: string; number: string; payUbosPaise: number }>('', 'POST', { offerId: offer.id, feePaise: offer.feePaise, payUbosPaise: offer.payUbosPaise, ...f, contactMobile: f.contactMobile.trim(), note: f.note.trim() || undefined });
      // If the payment page does not open, the order is still there under Orders with a Pay button.
      if (r.payUbosPaise > 0 && onlinePay) await payService(r.id).catch(() => onDone(r.number)); else onDone(r.number);
    } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  return (
    <form ref={box} onSubmit={send} className="flex w-full flex-col gap-3 rounded-md border border-solid border-border bg-secondary/40 p-4">
      <b>{offer.title}</b>
      <OfferFacts o={offer} />
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={t('Contact name')}><Input required minLength={2} maxLength={120} value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></Field>
        <Field label={t('Mobile')}><Input required type="tel" maxLength={16} value={f.contactMobile} onChange={(e) => setF({ ...f, contactMobile: e.target.value })} /></Field>
        <Field className="md:col-span-2" label={t('Anything the partner should know (optional)')}><Input maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
      <PaperPicker papers={papers} chosen={f.documentIds} toggle={toggle} />
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" required checked={f.agree} onChange={(e) => setF({ ...f, agree: e.target.checked })} />
        <span>{t('I agree to share my business name, contact details and the chosen papers with this partner for this work. The partner sees the contact details and papers only after taking the work, and until 30 days after it is done.')}</span></label>
      <Message kind="error">{err}</Message>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !f.agree}>{busy ? t('Please wait…') : offer.payUbosPaise > 0 && onlinePay ? t('Order and pay {amount}', { amount: inr(offer.payUbosPaise) }) : t('Place order')}</Button>
        <Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
      </div>
    </form>
  );
}

export function PaperPicker({ papers, chosen, toggle }: { papers: Paper[]; chosen: string[]; toggle: (id: string) => void }) {
  if (!papers.length) return <p className="m-0 text-sm text-muted-foreground">{t('No papers in your locker yet. You can add and share them later too.')}</p>;
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
      <legend className="p-0 text-sm font-medium">{t('Papers to share')}</legend>
      {papers.map((p) => <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={chosen.includes(p.id)} onChange={() => toggle(p.id)} /><span className="min-w-0 break-words">{p.title}</span></label>)}
    </fieldset>
  );
}
