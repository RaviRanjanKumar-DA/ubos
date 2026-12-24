'use client';

import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { apiKey, useApi, useQueryClient } from '@/lib/query';
import { useShell } from '@/components/AppShell';
import { Button, Card, Empty, Message, Select } from '@/components/ui';
import { Stars } from './Stars';

interface Data { surveys: { id: string; name: string }[]; rows: { id: string; survey: string; status: string; rating: number | null; comment: string | null; sentAt: string | null; answeredAt: string | null }[] }
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) : '');

/** A customer's ratings, and asking for one: by email, or with a link to send on WhatsApp. Used on the customer and the ticket. */
export function AskRating({ customerId, ticketId }: { customerId: string; ticketId?: string }) {
  const { can } = useShell();
  const path = `/api/v1/surveys/customers/${customerId}`;
  const { data } = useApi<Data>(can('support.ticket.view') && can('feature:svc.surveys') ? path : null);
  const qc = useQueryClient();
  const [survey, setSurvey] = useState('');
  const [link, setLink] = useState<{ url: string; text: string } | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data || (!data.surveys.length && !data.rows.length)) return null;
  const id = survey || data.surveys[0]?.id;

  const ask = async (how: 'email' | 'link') => {
    setBusy(true); setMsg(null); setLink(null);
    try {
      const r = await api<{ url?: string; question?: string }>(`/api/v1/surveys/${id}/send`, { method: 'POST', body: { customerId, ...(ticketId ? { ticketId } : {}), how } });
      if (r.url) setLink({ url: r.url, text: `${r.question}\n${r.url}` });
      else setMsg({ kind: 'notice', text: t('Email sent') });
      await qc.invalidateQueries({ queryKey: apiKey(path) });
    } catch (e) { setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : t('Could not send') }); }
    setBusy(false);
  };
  const copy = async () => { if (link) { await navigator.clipboard.writeText(link.url).catch(() => undefined); setMsg({ kind: 'notice', text: t('Link copied') }); } };

  return (
    <Card title={t('Ratings')} className="mt-3.5">
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {!data.rows.length && <Empty>{t('No rating from this customer yet.')}</Empty>}
      <ul className="m-0 list-none divide-y divide-border p-0">{data.rows.map((r) => (
        <li key={r.id} className="py-2 text-sm">{r.status === 'answered' ? <><Stars value={r.rating} /> {r.comment}</> : <span className="text-muted-foreground">{t('Asked, no answer yet')}</span>}<span className="block text-xs text-muted-foreground">{r.survey} · {day(r.answeredAt ?? r.sentAt)}</span></li>
      ))}</ul>
      {!!data.surveys.length && (
        <div className="flex flex-wrap items-center gap-2 pt-3">
          {data.surveys.length > 1 && <Select className="max-w-56" aria-label={t('Survey')} value={id} options={data.surveys.map((s) => [s.id, s.name])} onChange={(e) => setSurvey(e.target.value)} />}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => ask('email')}>{t('Ask by email')}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => ask('link')}>{t('Get a link')}</Button>
        </div>
      )}
      {link && (
        <div className="mt-3 flex flex-col gap-2 rounded-md bg-secondary p-3 text-sm">
          <p className="m-0 break-all">{link.url}</p>
          <p className="m-0 text-xs text-muted-foreground">{t('This link is only for this customer. It works once, for 30 days.')}</p>
          <div className="flex gap-2"><Button size="sm" onClick={copy}>{t('Copy link')}</Button><a className="btn sm outline" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(link.text)}`}>{t('Send on WhatsApp')}</a></div>
        </div>
      )}
    </Card>
  );
}
