'use client';

import { useState } from 'react';
import { SETUP_PARTNER_KINDS, STEP_STATES, serviceOpen, type StepState } from '@ubos/shared';
import { Badge, Button, Card, Message, Select, type Tone } from '@/components/ui';
import { biz, type Overview, type Paper } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import type { Offer, Offers, ServiceOrder } from '@/lib/services';
import { OrderForm } from './OrderForm';
import { ProfileForm } from './ProfileForm';

const TONE: Record<StepState, Tone> = { todo: 'grey', doing: 'warn', done: 'ok', not_needed: 'grey' };

/** The registrations this business needs, in order, with why, which papers, and the official website. */
export function StepsTab({ data, canManage, reload, sale, orders, papers, contact, onOrdered }: {
  data: Overview; canManage: boolean; reload: () => void; sale: Offers | null; orders: ServiceOrder[]; papers: Paper[]; contact: { name: string; mobile: string }; onOrdered: (number: string) => void;
}) {
  const [buying, setBuying] = useState<Offer | null>(null);
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState('');
  if (!data.profile) return canManage ? <ProfileForm initial={null} onSaved={reload} /> : <Message>{t('An organization admin has not filled in the business details yet.')}</Message>;
  if (editing) return <ProfileForm initial={data.profile} onSaved={() => { setEditing(false); reload(); }} onClose={() => setEditing(false)} />;
  const mark = async (key: string, state: string) => { setErr(''); try { await biz(`/steps/${key}`, 'PUT', { state }); reload(); } catch (x) { setErr(errorText(x)); } };
  const p = data.progress!;
  const groups = [['must', 'Needed for your business'], ['suggested', 'Good to have']] as const;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Message kind="error">{err}</Message>
      <Card title={t('{done} of {total} needed steps done', { done: p.done, total: p.total })} actions={canManage && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>{t('Change business details')}</Button>}>
        <div className="h-2 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={p.pct} aria-valuemin={0} aria-valuemax={100} aria-label={t('Progress')}><div className="h-full bg-brand" style={{ width: `${p.pct}%` }} /></div>
        <p className="mt-3 text-xs text-muted-foreground">{t('This is a guide, not legal advice. Rules differ by state and change: confirm with your CA before you apply.')}</p>
      </Card>
      {groups.map(([level, title]) => (
        <Card key={level} title={t(title)}>
          <ul className="m-0 grid list-none gap-4 p-0">
            {data.steps.filter((s) => s.level === level).map((s) => (
              <li key={s.key} className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4 last:border-0 last:pb-0">
                <div className="min-w-0 flex-1 basis-72">
                  <b>{t(s.title)}</b>
                  <p className="m-0 mt-1 text-sm">{t(s.why, s.vars)}</p>
                  <p className="m-0 mt-1 text-xs text-muted-foreground">{t('Papers')}: {s.documents.map((d) => t(d)).join(', ')}</p>
                  {s.url && <a className="text-sm" href={s.url} target="_blank" rel="noopener noreferrer">{t('Official website')} ({new URL(s.url).hostname.replace(/^www\./, '')})</a>}
                  {canManage && s.state !== 'done' && s.state !== 'not_needed' && <StepOffers offers={sale?.offers.filter((o) => o.stepKey === s.key) ?? []} ordered={orders.some((o) => o.stepKey === s.key && serviceOrdered(o.status))} buying={buying} choose={setBuying} />}
                </div>
                {canManage
                  ? <Select aria-label={`${t(s.title)}: ${t('Status')}`} className="max-w-40" value={s.state} onChange={(e) => mark(s.key, e.target.value)} options={Object.entries(STEP_STATES).map(([k, v]) => [k, t(v)])} />
                  : <Badge tone={TONE[s.state]}>{t(STEP_STATES[s.state])}</Badge>}
                {buying?.stepKey === s.key && sale && <OrderForm key={buying.id} offer={buying} onlinePay={sale.onlinePay} papers={papers} contact={contact} onClose={() => setBuying(null)} onDone={(n) => { setBuying(null); onOrdered(n); }} />}
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}

const serviceOrdered = (s: ServiceOrder['status']) => s === 'awaiting_payment' || serviceOpen(s);

/** A partner can do this step: its price, or a note that it is already ordered. */
function StepOffers({ offers, ordered, buying, choose }: { offers: Offer[]; ordered: boolean; buying: Offer | null; choose: (o: Offer) => void }) {
  if (ordered) return <p className="m-0 mt-2 text-sm"><Badge tone="ok">{t('Ordered. See the Orders tab.')}</Badge></p>;
  if (!offers.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {offers.filter((o) => o.id !== buying?.id).map((o) => <Button key={o.id} size="sm" onClick={() => choose(o)}>{offers.length > 1 ? o.partner ?? t(SETUP_PARTNER_KINDS[o.partnerKind]) : t('Get it done')} · {inr(o.feePaise + o.payUbosPaise)}</Button>)}
    </div>
  );
}
