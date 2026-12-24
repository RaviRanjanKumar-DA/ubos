'use client';

import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { askText } from '@/components/Dialogs';
import { Badge, Button, Card, Empty, Input, Message } from '@/components/ui';

interface Row { id: string; number: string; code: string; name: string; course: string; issuedOn: string; status: string; revokeReason: string | null; email: string | null; emailStatus: string; url: string }
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const MAIL: Record<string, string> = { queued: 'Email waiting', sent: 'Emailed', failed: 'Email failed' };

/** Every certificate given: open, copy the link, email again, or cancel a wrong one. */
export function Given() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const { data, error, refetch } = useApi<{ total: number; pages: number; rows: Row[] }>(`/api/v1/certificates?page=${page}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`);
  const act = async (r: Row, path: string, body: object, ok: string) => {
    setMsg(null);
    try { await api(`/api/v1/certificates/${r.id}/${path}`, { method: 'POST', body }); setMsg({ kind: 'notice', text: ok }); await refetch(); }
    catch (x) { setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : t('Could not save') }); }
  };
  const cancel = async (r: Row) => { const reason = await askText(t('Why is this certificate being cancelled?')); if (reason) await act(r, 'cancel', { reason }, t('Cancelled. Its QR code now says it is not valid.')); };
  return (
    <Card>
      <Input className="mb-3 max-w-sm" type="search" placeholder={t('Search name, course, number or code')} aria-label={t('Search name, course, number or code')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      <Message kind={msg ? msg.kind : 'error'}>{msg?.text ?? error?.message}</Message>
      {data && !data.rows.length && <Empty>{q ? t('Nothing found.') : t('No certificates given yet.')}</Empty>}
      <ul className="m-0 list-none divide-y divide-border p-0">
        {data?.rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0">
              <b>{r.name}</b>
              <div className="text-xs break-words text-muted-foreground">{r.course} · {r.number} · {day(r.issuedOn)}</div>
              {r.status === 'revoked' ? <Badge tone="bad">{t('Cancelled')}{r.revokeReason && `: ${r.revokeReason}`}</Badge> : MAIL[r.emailStatus] && <Badge tone={r.emailStatus === 'failed' ? 'bad' : 'grey'}>{t(MAIL[r.emailStatus])}</Badge>}
            </div>
            {r.status === 'valid' && (
              <div className="flex flex-wrap gap-1">
                <a className="btn sm outline" href={r.url} target="_blank" rel="noreferrer">{t('Open')}</a>
                <Button size="sm" variant="ghost" onClick={() => navigator.clipboard.writeText(r.url).then(() => setMsg({ kind: 'notice', text: t('Link copied') })).catch(() => undefined)}>{t('Copy link')}</Button>
                {r.email && r.emailStatus !== 'queued' && <Button size="sm" variant="ghost" onClick={() => act(r, 'email', {}, t('The email goes out in the next few minutes.'))}>{t('Email')}</Button>}
                <Button size="sm" variant="ghost" onClick={() => cancel(r)}>{t('Cancel')}</Button>
              </div>)}
          </li>
        ))}
      </ul>
      {!!data && data.pages > 1 && <div className="flex items-center gap-2 pt-2 text-sm"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('Newer')}</Button>{page} / {data.pages}<Button size="sm" variant="outline" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>{t('Older')}</Button></div>}
    </Card>
  );
}
