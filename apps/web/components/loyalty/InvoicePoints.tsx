'use client';

import { useState } from 'react';
import { pointStep } from '@ubos/shared';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { points } from './PointsBook';

type OnInvoice = { enabled: false } | { enabled: true; balance: number; usable: number; valuePaise: number; minRedeem: number; maxPct: number; canUse: boolean };

/** On an issued invoice: use the customer's loyalty points. `version` changes when money on the invoice changes. */
export function InvoicePoints({ invoiceId, version, onUsed }: { invoiceId: string; version: string; onUsed: () => void }) {
  const { data: d, refetch } = useApi<OnInvoice>(`/api/v1/invoices/${invoiceId}/loyalty`, { deps: [version] });
  const [typed, setTyped] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!d?.enabled || (d.balance <= 0 && !msg)) return null;
  const n = Number(typed ?? d.usable);
  const step = pointStep(d.valuePaise);
  const ok = n >= d.minRedeem && n <= d.usable && n % step === 0;
  const use = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const r = await api<{ number: string; totalPaise: number }>(`/api/v1/invoices/${invoiceId}/loyalty`, { method: 'POST', body: { points: n } });
      setMsg({ kind: 'notice', text: t('{n} points used: {value} less to pay (credit note {number}).', { n: points(n), value: inr(r.totalPaise), number: r.number }) });
      setTyped(null); refetch(); onUsed();
    } catch (x) { setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : t('Failed') }); } finally { setBusy(false); }
  };
  return (
    <Card className="mt-4" title={t('Loyalty points')}>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <p className="m-0 text-sm">{t('The customer has {n} points, worth {worth}.', { n: points(Math.max(0, d.balance)), worth: inr(Math.max(0, d.balance) * d.valuePaise, 2) })}</p>
      {d.canUse && (d.usable ? (
        <form onSubmit={use} className="mt-3 flex flex-wrap items-end gap-3">
          <Field label={t('Points to use')} hint={step > 1 ? t('At most {n}, in steps of {step}', { n: points(d.usable), step }) : t('At most {n} on this invoice', { n: points(d.usable) })}><Input inputMode="numeric" value={typed ?? String(d.usable)} onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))} /></Field>
          <Button type="submit" disabled={busy || !ok}>{ok ? t('Take {value} off', { value: inr(n * d.valuePaise) }) : t('Use points')}</Button>
        </form>
      ) : <p className="m-0 mt-1 text-xs text-muted-foreground">{t('Points cannot be used here now: at least {min} at once, at most {pct}% of an invoice, and only on what is still due.', { min: d.minRedeem, pct: d.maxPct })}</p>)}
      {d.canUse && d.usable > 0 && <p className="m-0 mt-2 text-xs text-muted-foreground">{t('This makes a credit note without GST. Cancel that note to give the points back.')}</p>}
    </Card>
  );
}
