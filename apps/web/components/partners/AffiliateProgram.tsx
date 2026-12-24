'use client';

import { useEffect, useState } from 'react';
import { AFFILIATE, PARTNER } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { toPaise } from '@/lib/money';
import { useApi } from '@/lib/query';
import { Button, Card, Field, Input, Message } from '@/components/ui';

interface Settings { isEnabled: boolean; selfJoin: boolean; review: boolean; commissionPct: number; commissionFlatPaise: number; linkDays: number; terms: string | null; allEvents: boolean; targets: string[] }
interface Data { settings: Settings; pages: { target: string; type: string; title: string }[]; portalOn: boolean }
const TYPE: Record<string, string> = { page: 'Landing page', form: 'Lead form', gallery: 'Product gallery', checkout: 'Checkout page' };

/** Partners → Affiliate links (8.5): the rules of the program and which pages can be shared. */
export function AffiliateProgram({ canManage }: { canManage: boolean }) {
  const { data, error, refetch } = useApi<Data>('/api/v1/affiliates/settings');
  const [f, setF] = useState<(Omit<Settings, 'commissionPct' | 'commissionFlatPaise' | 'linkDays'> & { pct: string; flat: string; days: string }) | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  useEffect(() => { if (data) { const { commissionPct, commissionFlatPaise, linkDays, ...s } = data.settings; setF({ ...s, pct: String(commissionPct), flat: String(commissionFlatPaise / 100), days: String(linkDays) }); } }, [data]);
  if (!data || !f) return <Card>{error ? <Message kind="error">{error.message}</Message> : t('Loading…')}</Card>;
  const tick = (k: 'isEnabled' | 'selfJoin' | 'review' | 'allEvents', label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /><span>{label}{note && <span className="block text-xs text-muted-foreground">{note}</span>}</span></label>
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    const { pct, flat, days, ...s } = f;
    const live = new Set(data.pages.map((p) => p.target));
    try {
      await api('/api/v1/affiliates/settings', { method: 'PUT', body: { ...s, terms: s.terms?.trim() || null, targets: s.targets.filter((x) => live.has(x)), commissionPct: Number(pct) || 0, commissionFlatPaise: toPaise(flat) ?? 0, linkDays: Number(days) || 30 } });
      setMsg({ kind: 'notice', text: t('Saved.') }); await refetch();
    } catch (x) { setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : t('Could not save') }); }
  };
  return (
    <Card title={t('Affiliate program')}>
      <form onSubmit={save}>
        <fieldset disabled={!canManage} className="m-0 flex max-w-2xl flex-col gap-4 border-0 p-0">
          <p className="m-0 text-sm text-muted-foreground">{t('Partners and customers share their own link. A new lead or a paid event ticket that comes through it is counted for them, and you approve and pay the commission under Commissions.')}</p>
          {tick('isEnabled', t('Affiliate links are on'))}
          {tick('selfJoin', t('Customers can join by themselves from the customer portal'), data.portalOn ? undefined : t('The customer portal is off. Turn it on under Customer portal first.'))}
          {tick('review', t('Check each request before links start working'))}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('New affiliates earn %')}><Input type="number" min={0} max={PARTNER.maxPct} step="0.1" value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value })} /></Field>
            <Field label={t('Plus fixed ₹ per sale')}><Input type="number" min={0} step="1" value={f.flat} onChange={(e) => setF({ ...f, flat: e.target.value })} /></Field>
            <Field label={t('A link counts for (days)')}><Input type="number" min={1} max={AFFILIATE.maxLinkDays} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>
          </div>
          <p className="m-0 text-xs text-muted-foreground">{t('Changing this does not change people who already joined. Change them one by one under Partners.')}</p>
          <div className="flex flex-col gap-2"><b className="text-sm">{t('What can be shared')}</b>
            {tick('allEvents', t('All open events'))}
            {data.pages.map((p) => (
              <label key={p.target} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.targets.includes(p.target)} onChange={(e) => setF({ ...f, targets: e.target.checked ? [...f.targets, p.target] : f.targets.filter((x) => x !== p.target) })} />{p.title} <span className="text-xs text-muted-foreground">{t(TYPE[p.type] ?? p.type)}</span></label>
            ))}
          </div>
          <Field label={t('Rules people agree to when they join (optional)')}><textarea className="input h-auto! py-2" rows={5} maxLength={5000} value={f.terms ?? ''} onChange={(e) => setF({ ...f, terms: e.target.value })} /></Field>
          <Message kind={msg?.kind}>{msg?.text}</Message>
          {canManage && <div><Button type="submit">{t('Save')}</Button></div>}
        </fieldset>
      </form>
    </Card>
  );
}
