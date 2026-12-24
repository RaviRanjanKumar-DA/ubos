'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { MEMBERSHIP_EVERY } from '@ubos/shared';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import type { Person, Plan } from '@/lib/memberships';
import { Button, Empty, Field, Input, Message, Select } from '@/components/ui';

/** Picks a customer and a plan, and makes the page the customer approves the payments on. */
export function AddMember({ plans, onClose }: { plans: Plan[]; onClose: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [who, setWho] = useState<Person | null>(null);
  const [planId, setPlanId] = useState(plans.length === 1 ? plans[0].id : '');
  const [mail, setMail] = useState(true);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const text = q.trim();
  const { data } = useApi<Person[]>(text.length > 1 && !who ? `/api/v1/memberships/candidates?q=${encodeURIComponent(text)}` : null);
  const add = async () => {
    setBusy(true); setErr('');
    try { const m = await api<{ id: string }>('/api/v1/memberships', { method: 'POST', body: { planId, customerId: who!.id, sendEmail: mail && !!who!.email } }); router.push(`/app/memberships/${m.id}`); } catch (x) { setErr(t(errorText(x))); setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-4">
      {who ? (
        <div className="flex items-center justify-between gap-3 rounded-md border border-solid border-border p-3 text-sm"><span>{who.name}<span className="block text-xs text-muted-foreground">{[who.code, who.mobile, who.email].filter(Boolean).join(' · ')}</span></span><Button size="sm" variant="ghost" onClick={() => setWho(null)}>{t('Change')}</Button></div>
      ) : (
        <div>
          <Input type="search" autoFocus aria-label={t('Search name, mobile, email or customer ID')} placeholder={t('Search name, mobile, email or customer ID')} value={q} onChange={(e) => setQ(e.target.value)} />
          {data && !data.length && <Empty>{t('Nobody found. Add the person as a lead first.')}</Empty>}
          <ul className="m-0 mt-2 max-h-64 list-none divide-y divide-border overflow-y-auto p-0">{data?.map((c) => <li key={c.id}><button type="button" className="w-full cursor-pointer border-0 bg-transparent px-1 py-2 text-left text-sm hover:bg-muted" onClick={() => setWho(c)}>{c.name}<span className="block text-xs text-muted-foreground">{[c.code, c.mobile].filter(Boolean).join(' · ')}</span></button></li>)}</ul>
        </div>
      )}
      <Field label={t('Plan')}><Select value={planId} onChange={(e) => setPlanId(e.target.value)} options={[...(plans.length === 1 ? [] : [['', t('Choose…')] as [string, string]]), ...plans.map((p): [string, string] => [p.id, `${p.name} · ${inr(p.pricePaise)} · ${t(MEMBERSHIP_EVERY[p.every].label)}`])]} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mail && who?.email !== null} disabled={who?.email === null} onChange={(e) => setMail(e.target.checked)} />{t('Email the page to the customer')}</label>
      <p className="m-0 text-xs text-muted-foreground">{t('Nothing is taken until the customer approves it on the Razorpay page.')}</p>
      <Message kind="error">{err}</Message>
      <div className="flex gap-2"><Button disabled={!who || !planId || busy} onClick={add}>{busy ? t('Please wait…') : t('Add member')}</Button><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button></div>
    </div>
  );
}
