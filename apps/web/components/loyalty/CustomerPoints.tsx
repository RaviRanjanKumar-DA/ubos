'use client';

import { useState } from 'react';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { useShell } from '@/components/AppShell';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { pointDay, points, PointsBook, type PointRow } from './PointsBook';

interface Book { enabled: boolean; valuePaise: number; canAdjust: boolean; balance: number; expiring: number; expiringAt: string | null; entries: PointRow[] }

/** On Customer 360: this customer's loyalty points. Hidden until the business uses points. */
export function CustomerPoints({ customerId }: { customerId: string }) {
  const { can } = useShell();
  const { data: d, refetch } = useApi<Book>(can('finance.invoice.view') ? `/api/v1/customers/${customerId}/loyalty` : null);
  const [form, setForm] = useState<{ n: string; reason: string } | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (!d || (!d.enabled && !d.entries.length)) return null;
  const change = async (sign: 1 | -1) => {
    if (!form) return;
    setBusy(true); setErr('');
    try { await api(`/api/v1/customers/${customerId}/loyalty/adjust`, { method: 'POST', body: { points: sign * Number(form.n), reason: form.reason } }); setForm(null); refetch(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : t('Failed')); } finally { setBusy(false); }
  };
  const ready = !!form && Number(form.n) > 0 && form.reason.trim().length >= 3;
  return (
    <Card className="my-4" title={t('Loyalty points')} actions={d.enabled && d.canAdjust && !form && <Button size="sm" variant="outline" onClick={() => setForm({ n: '', reason: '' })}>{t('Add or take away')}</Button>}>
      <p className="m-0"><b className="text-xl">{points(d.balance)}</b> <span className="text-sm text-muted-foreground">{t('worth {worth}', { worth: inr(Math.max(0, d.balance) * d.valuePaise, 2) })}{d.expiring && d.expiringAt ? ` · ${t('{n} expire soon, the first on {day}', { n: points(d.expiring), day: pointDay(d.expiringAt) })}` : ''}</span></p>
      {form && (
        <div className="mt-3 grid gap-3 rounded-lg border border-solid border-border p-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
          <Field label={t('Points')}><Input inputMode="numeric" maxLength={6} value={form.n} onChange={(e) => setForm({ ...form, n: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label={t('Reason')}><Input maxLength={200} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button size="sm" disabled={busy || !ready} onClick={() => change(1)}>{t('Add points')}</Button>
            <Button size="sm" variant="outline" disabled={busy || !ready} onClick={() => change(-1)}>{t('Take away points')}</Button>
            <Button size="sm" variant="ghost" onClick={() => { setForm(null); setErr(''); }}>{t('Cancel')}</Button>
          </div>
        </div>
      )}
      <Message kind="error">{err}</Message>
      {d.entries.length > 0 && <div className="mt-3 max-h-72 overflow-y-auto"><PointsBook rows={d.entries} /></div>}
    </Card>
  );
}
