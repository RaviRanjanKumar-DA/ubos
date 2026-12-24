'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { LoyaltyRules } from '@ubos/shared';
import { Badge, Button, Card, DataTable, Field, Input, Message, PageHeader, Stat, StatRow } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { inr, toPaise } from '@/lib/money';
import { useApi } from '@/lib/query';

type Settings = LoyaltyRules & { enabled: boolean; expiryMonths: number | null };
interface Overview {
  settings: Settings; canEdit: boolean;
  stats: { balance: number; worthPaise: number; given30: number; used30: number };
  customers: { id: string; name: string; code: string; points: number }[];
}
const num = (n: number) => n.toLocaleString('en-IN');

function SettingsForm({ s, onSaved }: { s: Settings; onSaved: (text: string) => void }) {
  const [f, setF] = useState({ earn: String(s.earnPer100), value: String(s.valuePaise / 100), min: String(s.minRedeem), pct: String(s.maxPct), months: s.expiryMonths ? String(s.expiryMonths) : '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.replace(k === 'value' ? /[^\d.]/g : /\D/g, '') }) });
  const valuePaise = toPaise(f.value || '0') ?? 0;
  const save = async (enabled: boolean) => {
    setBusy(true); setErr('');
    try {
      await api('/api/v1/loyalty', { method: 'PUT', body: { enabled, earnPer100: Number(f.earn), valuePaise, minRedeem: Number(f.min), maxPct: Number(f.pct), expiryMonths: f.months ? Number(f.months) : null } });
      onSaved(enabled === s.enabled ? t('Rules saved.') : enabled ? t('Loyalty points are on. Every payment from now on earns points.') : t('Loyalty points are off. Points already given are kept.'));
    } catch (e) { setErr(e instanceof ApiError ? e.message : t('Failed')); } finally { setBusy(false); }
  };
  return (
    <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save(s.enabled); }}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label={t('Points for every ₹100 received')}><Input required inputMode="numeric" {...field('earn')} /></Field>
        <Field label={t('One point is worth ₹')}><Input required inputMode="decimal" {...field('value')} /></Field>
        <Field label={t('Fewest points used at once')}><Input required inputMode="numeric" {...field('min')} /></Field>
        <Field label={t('Most of one invoice paid by points, %')}><Input required inputMode="numeric" {...field('pct')} /></Field>
        <Field label={t('Points expire after, months')} hint={t('Leave empty if points never expire.')}><Input inputMode="numeric" {...field('months')} /></Field>
      </div>
      <p className="m-0 text-sm text-muted-foreground">{t('A customer who pays ₹10,000 gets {points} points, worth {worth} next time.', { points: num(Number(f.earn) * 100), worth: inr(Number(f.earn) * 100 * valuePaise, 2) })}</p>
      <Message kind="error">{err}</Message>
      <div className="flex flex-wrap gap-2">
        {s.enabled ? <><Button type="submit" disabled={busy}>{t('Save rules')}</Button><Button variant="outline" disabled={busy} onClick={() => save(false)}>{t('Switch off')}</Button></>
          : <Button disabled={busy} onClick={() => save(true)}>{t('Switch on loyalty points')}</Button>}
      </div>
    </form>
  );
}

export default function LoyaltyPage() {
  const [q, setQ] = useState('');
  const { data, error, refetch } = useApi<Overview>(`/api/v1/loyalty${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`);
  const [last, setLast] = useState<Overview>();
  const [note, setNote] = useState('');
  if (data && data !== last) setLast(data);
  const d = data ?? last;
  if (!d) return error ? <Message kind="error">{error.message}</Message> : <div className="muted">{t('Loading…')}</div>;
  return (
    <>
      <PageHeader title={t('Loyalty points')} note={t('Customers earn points when they pay and use them on their next invoice.')} actions={<Badge tone={d.settings.enabled ? 'ok' : 'grey'}>{d.settings.enabled ? t('On') : t('Off')}</Badge>} />
      <Message>{note}</Message>
      <div className="flex flex-col gap-4">
        {(d.settings.enabled || d.customers.length > 0) && <StatRow>
          <Stat label={t('Points customers hold')} value={num(d.stats.balance)} note={t('worth {worth}', { worth: inr(d.stats.worthPaise) })} />
          <Stat label={t('Given in 30 days')} value={num(d.stats.given30)} />
          <Stat label={t('Used in 30 days')} value={num(d.stats.used30)} />
        </StatRow>}
        <Card title={t('Rules')}>
          {d.canEdit ? <SettingsForm key={String(d.settings.enabled)} s={d.settings} onSaved={(text) => { setNote(text); refetch(); }} />
            : <p className="m-0 text-sm text-muted-foreground">{t('{earn} points for every ₹100 received. One point is worth {worth}. Only an organization admin can change this.', { earn: d.settings.earnPer100, worth: inr(d.settings.valuePaise, 2) })}</p>}
        </Card>
        <Card title={t('Customers with points')}>
          <div className="mb-3 max-w-sm"><Input aria-label={t('Search')} placeholder={t('Name, ID or mobile')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <DataTable rows={d.customers} rowKey={(c) => c.id} empty={q ? t('Nothing matches.') : t('No one has points yet.')} columns={[
            { key: 'name', label: t('Customer'), render: (c) => <Link href={`/app/customers/${c.id}`}>{c.name} <span className="text-xs text-muted-foreground">{c.code}</span></Link> },
            { key: 'points', label: t('Points'), render: (c) => num(c.points) },
            { key: 'worth', label: t('Worth'), render: (c) => inr(Math.max(0, c.points) * d.settings.valuePaise, 2) },
          ]} />
        </Card>
      </div>
    </>
  );
}
