'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { MEMBERSHIP_EVERY, MEMBERSHIP_STATUSES, membershipEnded } from '@ubos/shared';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { dayOf, type Member } from '@/lib/memberships';
import { askConfirm } from '@/components/Dialogs';
import { CopyLink } from '@/components/memberships/CopyLink';
import { Badge, Button, Card, DataTable, Message, PageHeader } from '@/components/ui';

const ENDED_BY: Record<string, string> = { customer: 'by the customer', staff: 'by your team', gateway: 'at Razorpay or the bank' };

export default function MemberPage() {
  const { id } = useParams<{ id: string }>();
  const { data: m, error, refetch } = useApi<Member>(`/api/v1/memberships/${id}`);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!m) return <Message kind={error ? 'error' : 'notice'}>{error ? t(error.message) : t('Loading…')}</Message>;
  const run = async (path: string, done: string | ((r: { found?: number }) => string)) => {
    setBusy(true); setMsg(null);
    try { const r = await api<{ found?: number }>(`/api/v1/memberships/${id}/${path}`, { method: 'POST', body: {} }); setMsg({ kind: 'notice', text: typeof done === 'string' ? done : done(r) }); refetch(); } catch (x) { setMsg({ kind: 'error', text: t(errorText(x)) }); }
    setBusy(false);
  };
  const cancel = async () => { if (await askConfirm(t('Stop this membership? No more money is taken, and it cannot be started again. Access stays until the paid time is over.'), t('Stop payments'))) await run('cancel', t('The membership is cancelled.')); };
  const status = MEMBERSHIP_STATUSES[m.status];
  const facts: [string, React.ReactNode][] = [
    [t('Price'), `${inr(m.pricePaise)} · ${t(MEMBERSHIP_EVERY[m.every].label)}`],
    [t('Payments'), m.cycles ? `${m.paidCount} / ${m.cycles}` : m.paidCount],
    ...(m.nextChargeAt ? [[t('Next payment'), dayOf(m.nextChargeAt)] as [string, string]] : []),
    ...(m.paidUntil ? [[t('Paid until'), dayOf(m.paidUntil)] as [string, string]] : []),
    ...(m.access ? [[t('Access until'), m.access.status === 'revoked' ? t('Taken away') : m.access.expiresAt ? dayOf(m.access.expiresAt) : t('No end')] as [string, string]] : []),
    ...(m.consentAt ? [[t('Agreed on the join page'), dayOf(m.consentAt)] as [string, string]] : []),
    ...(m.endedAt ? [[t('Ended'), `${dayOf(m.endedAt)}${m.endedBy ? ` ${t(ENDED_BY[m.endedBy] ?? '')}` : ''}${m.endReason ? `: ${m.endReason}` : ''}`] as [string, string]] : []),
  ];
  return (
    <>
      <div className="mb-2 text-sm"><Link href="/app/memberships">← {t('All members')}</Link></div>
      <PageHeader title={m.customer.name} note={m.plan.name} actions={m.canWork && !membershipEnded(m.status) && <><Button size="sm" variant="outline" disabled={busy} onClick={() => run('check', (r) => (r.found ? t('{n} missing payments found.', { n: r.found }) : t('Up to date with Razorpay.')))}>{t('Check with Razorpay')}</Button><Button size="sm" variant="danger" disabled={busy} onClick={cancel}>{t('Cancel membership')}</Button></>} />
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {m.url && (
        <Card title={m.status === 'created' ? t('The customer has to approve the payments') : t('The customer has to pay')} className="mb-4">
          <p className="mt-0 text-sm text-muted-foreground">{m.status === 'created' ? t('Send them this page. It is open until {date}.', { date: dayOf(m.urlUntil!) }) : t('On this page they can pay or choose another way to pay.')}</p>
          <div className="flex flex-wrap gap-2"><CopyLink url={m.url} label={t('Copy link')} />{m.canWork && m.customer.email && m.status !== 'pending' && <Button size="sm" variant="outline" disabled={busy} onClick={() => run('send-link', t('Email sent.'))}>{t('Email it')}</Button>}</div>
        </Card>
      )}
      <Card className="mb-4" title={<span className="flex items-center gap-2">{t('Membership')} <Badge tone={status.tone}>{t(status.label)}</Badge></span>}>
        <dl className="m-0 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">{facts.map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="m-0">{v}</dd></div>)}</dl>
        <p className="mb-0 mt-4 text-sm"><Link href={`/app/customers/${m.customer.id}`}>{[m.customer.code, m.customer.mobile, m.customer.email].filter(Boolean).join(' · ')}</Link></p>
      </Card>
      <Card title={t('Payments')}>
        <DataTable rows={m.charges} rowKey={(c) => c.id} empty={t('No payment yet.')} columns={[
          { key: 'at', label: t('Date'), render: (c) => dayOf(c.paidAt) },
          { key: 'for', label: t('For'), render: (c) => `${dayOf(c.periodStart)} – ${dayOf(c.periodEnd)}` },
          { key: 'amt', label: t('Amount'), align: 'right', render: (c) => inr(c.amountPaise) },
          { key: 'bill', label: t('Bill'), render: (c) => (c.invoiceId ? <Link href={`/app/invoices/${c.invoiceId}`}>{c.invoiceNumber}</Link> : <><Badge tone="bad">{t('No bill')}</Badge>{c.problem && <div className="mt-1 text-xs text-muted-foreground">{t(c.problem)}</div>}{m.canBill && <Button size="sm" variant="outline" className="mt-1" disabled={busy} onClick={() => run(`charges/${c.id}/bill`, t('The bill is made.'))}>{t('Make bill')}</Button>}</>) },
        ]} />
      </Card>
    </>
  );
}
