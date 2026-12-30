'use client';

import { useState } from 'react';
import { OPEN_STAGES, openOfferFields } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, Field, Input } from '@/components/ui';
import { dayText } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istDay, istWhen } from '@/lib/ist';
import { OFFER_STATUS, recruit, toPaise, type CandidateView, type Offer, type Say } from '@/lib/recruitment';

const inDays = (n: number) => istDay(new Date(Date.now() + n * 86_400_000));

function NewOffer({ d, onDone, onClose }: { d: CandidateView; onDone: Say; onClose: () => void }) {
  const [f, setF] = useState({ designation: d.candidate.job.title.slice(0, 80), pay: '', joiningOn: inDays(15), validUntil: inDays(7), place: d.candidate.job.city ?? '', duties: '', probation: t('6 months'), notice: t('30 days') }), [busy, setBusy] = useState(false);
  const put = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const { pay, ...rest } = f;
    try { await recruit(`/candidates/${d.candidate.id}/offers`, 'POST', { ...rest, ctcPaise: toPaise(pay) ?? 0 }); onClose(); onDone({ kind: 'notice', text: t('The letter is written. Read it, then send it.') }); } catch (x) { onDone({ kind: 'error', text: errorText(x) }); setBusy(false); }
  };
  return (
    <form onSubmit={save} className="grid gap-3 rounded-md bg-secondary p-3 sm:grid-cols-2">
      <Field label={t('Position')}><Input required minLength={2} maxLength={80} value={f.designation} onChange={put('designation')} /></Field>
      <Field label={t('Pay per year, cost to company (₹)')}><Input required inputMode="decimal" pattern="[0-9,.]+" value={f.pay} onChange={put('pay')} placeholder="300000" /></Field>
      <Field label={t('Joining date')}><Input type="date" required value={f.joiningOn} onChange={put('joiningOn')} /></Field>
      <Field label={t('Last day to answer')}><Input type="date" required value={f.validUntil} onChange={put('validUntil')} /></Field>
      <Field label={t('Place of work')}><Input maxLength={200} value={f.place} onChange={put('place')} /></Field>
      <Field label={t('Main duties')}><Input maxLength={500} value={f.duties} onChange={put('duties')} /></Field>
      <Field label={t('Probation')}><Input maxLength={100} value={f.probation} onChange={put('probation')} /></Field>
      <Field label={t('Notice period')}><Input maxLength={100} value={f.notice} onChange={put('notice')} /></Field>
      <div className="flex gap-2 sm:col-span-2"><Button type="submit" size="sm" disabled={busy}>{t('Write the letter')}</Button><Button size="sm" variant="ghost" onClick={onClose}>{t('Close')}</Button></div>
    </form>
  );
}

/** One letter: a draft can be edited, a sent one is frozen. */
function OneOffer({ o, d, onDone }: { o: Offer; d: CandidateView; onDone: Say }) {
  const [text, setText] = useState(o.letter), [link, setLink] = useState(''), [busy, setBusy] = useState(false), open = openOfferFields(text), draft = o.status === 'draft';
  const run = async (fn: () => Promise<string | void>) => { setBusy(true); try { const say = await fn(); onDone({ kind: 'notice', text: say || t('Saved.') }); } catch (e) { onDone({ kind: 'error', text: errorText(e) }); } setBusy(false); };
  const save = async () => { if (text !== o.letter) await recruit(`/offers/${o.id}`, 'PATCH', { letter: text }); };
  const send = () => run(async () => { if (draft) await save(); const r = await recruit<{ url: string; told: boolean }>(`/offers/${o.id}/send`); setLink(r.url); return r.told ? t('Sent by email. You can also share the link.') : t('No email was sent. Please share the link yourself.'); });
  const withdraw = async () => { if (await askConfirm(t('Withdraw this offer? The candidate is told by email and the link stops working.'))) await run(async () => { await recruit(`/offers/${o.id}/withdraw`); setLink(''); }); };
  const message = `${t('Your offer letter from us. Please read it and answer here:')}\n${link}`;
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-2"><b>{o.designation}</b><span>₹{(o.ctcPaise / 100).toLocaleString('en-IN')} {t('a year')}</span><Badge tone={OFFER_STATUS[o.status][1]}>{t(OFFER_STATUS[o.status][0])}</Badge></div>
      <div className="text-muted-foreground">
        {t('Joining on {date}, answer by {until}.', { date: dayText(o.joiningOn), until: dayText(o.validUntil) })}
        {o.status === 'sent' && ` ${o.viewedAt ? t('Opened on {when}.', { when: istWhen(o.viewedAt) }) : t('Not opened yet.')}`}
        {o.answeredAt && o.acceptedName && ` ${t('Accepted by {name} on {when}.', { name: o.acceptedName, when: istWhen(o.answeredAt) })}`}
        {o.declineReason && ` ${t('Reason: {text}', { text: o.declineReason })}`}
      </div>
      {draft && (
        <Field label={t('Letter')} hint={open.length ? <span className="text-destructive">{t('Still to fill in:')} {open.map((x) => `{{${x}}}`).join(' ')}</span> : t('Read it once more. After sending it cannot be changed.')}>
          <textarea className="input" rows={18} maxLength={12000} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      )}
      {link && o.status === 'sent' && (
        <div className="flex flex-col gap-2 rounded-md bg-secondary p-3">
          <span className="break-all">{link}</span>
          <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(link).then(() => onDone({ kind: 'notice', text: t('Copied') }), () => undefined)}>{t('Copy link')}</Button><a className="btn sm outline" target="_blank" rel="noreferrer" href={`https://wa.me/${d.candidate.mobile.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`}>{t('Send on WhatsApp')}</a></div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {draft && <><Button size="sm" disabled={busy || !!open.length} onClick={() => void send()}>{t('Send the letter')}</Button><Button size="sm" variant="outline" disabled={busy || text === o.letter} onClick={() => void run(save)}>{t('Save')}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => { await recruit(`/offers/${o.id}`, 'DELETE'); })}>{t('Delete')}</Button></>}
        {o.status === 'sent' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void send()}>{t('Send again with a new link')}</Button>}
        {['sent', 'accepted'].includes(o.status) && d.candidate.stage !== 'hired' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void withdraw()}>{t('Withdraw')}</Button>}
        {!draft && <a className="btn sm ghost" href={`/print/offer/${o.id}`} target="_blank" rel="noreferrer">{t('Print')}</a>}
      </div>
    </div>
  );
}

export function OfferPanel({ d, onDone }: { d: CandidateView; onDone: Say }) {
  const [add, setAdd] = useState(false), busy = d.offers.some((o) => ['draft', 'sent', 'accepted'].includes(o.status)), going = OPEN_STAGES.includes(d.candidate.stage);
  if (!d.offers.length && !going) return null;
  return (
    <Card title={t('Offer letter')} actions={!busy && !add && going && <Button size="sm" variant="outline" onClick={() => setAdd(true)}>{t('Write an offer')}</Button>}>
      {add && <NewOffer d={d} onDone={onDone} onClose={() => setAdd(false)} />}
      {!d.offers.length && !add && <p className="m-0 text-sm text-muted-foreground">{t('No offer yet. UBOS writes the letter from your text, and the candidate accepts it on a private page.')}</p>}
      <div className="flex flex-col gap-5">{d.offers.map((o) => <OneOffer key={o.id} o={o} d={d} onDone={onDone} />)}</div>
    </Card>
  );
}
