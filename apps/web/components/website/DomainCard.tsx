'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, DataTable, Field, Input, Message } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import type { DomainRow } from '@/lib/website-admin';

const STATUS: Record<DomainRow['status'], [string, 'warn' | 'ok']> = { dns: ['Waiting for DNS', 'warn'], waiting: ['Being switched on', 'warn'], live: ['Live', 'ok'] };

/** The customer's own domain for a website or a landing page: add it, the DNS records to type, and how far it is. */
export function DomainCard({ kind, targetId, suggest = '' }: { kind: 'website' | 'landing'; targetId: string; suggest?: string }) {
  const [rows, setRows] = useState<DomainRow[] | null>(null);
  const [host, setHost] = useState(suggest);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<{ domains: DomainRow[] }>(`/api/v1/site-domains?kind=${kind}&targetId=${targetId}`).then((r) => setRows(r.domains)), [kind, targetId]);
  useEffect(() => { load().catch((e) => setMsg({ kind: 'error', text: errorText(e) })); }, [load]);
  const run = async (job: () => Promise<string | void>) => { setBusy(true); setMsg(null); try { const text = await job(); await load(); if (text) setMsg({ kind: 'notice', text }); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); } setBusy(false); };
  const add = (e: React.FormEvent) => { e.preventDefault(); run(async () => { await api('/api/v1/site-domains', { method: 'POST', body: { kind, targetId, host } }); setHost(''); }); };
  const check = (d: DomainRow) => run(async () => { const r = await api<{ status: string; problem: string | null }>(`/api/v1/site-domains/${d.id}/check`, { method: 'POST' }); return r.status === 'live' ? t('Your domain is live.') : undefined; });
  const remove = (d: DomainRow) => run(async () => { if (await askConfirm(t('Stop using {host}? The site stays on its UBOS address.', { host: d.host }), t('Remove'))) await api(`/api/v1/site-domains/${d.id}`, { method: 'DELETE' }); });
  return (
    <Card title={t('Your own domain')}>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="flex flex-col gap-4">
        {rows?.map((d) => (
          <div key={d.id} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {d.status === 'live' ? <a href={`https://${d.host}`} target="_blank" rel="noopener noreferrer"><b>{d.host}</b></a> : <b>{d.host}</b>}
              <Badge tone={STATUS[d.status][1]}>{t(STATUS[d.status][0])}</Badge>
              {d.status !== 'live' && <Button size="sm" variant="outline" disabled={busy} onClick={() => check(d)}>{t('Check now')}</Button>}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => remove(d)}>{t('Remove')}</Button>
            </div>
            {d.problem && <p className="m-0 text-sm text-muted-foreground">{t(d.problem)}</p>}
            {d.status === 'dns' && (
              <>
                <p className="m-0 text-sm">{t('Open the DNS page of the company you bought the domain from (GoDaddy, Hostinger, BigRock…) and add these. Remove any other A record with the same name.')}</p>
                <DataTable rows={d.records} rowKey={(r) => r.type} columns={[
                  { key: 'type', label: t('Type'), render: (r) => r.type }, { key: 'name', label: t('Name'), render: (r) => <code>{r.name}</code> },
                  { key: 'value', label: t('Value'), render: (r) => <span className="flex flex-wrap items-center gap-2"><code className="break-all">{r.value}</code><Button size="sm" variant="ghost" onClick={() => navigator.clipboard?.writeText(r.value).then(() => setMsg({ kind: 'notice', text: t('Copied.') }))}>{t('Copy')}</Button></span> },
                ]} />
                <p className="m-0 text-sm text-muted-foreground">{t('Email on this domain is not touched. UBOS looks again every ten minutes and tells you when it is live.')}</p>
              </>
            )}
          </div>
        ))}
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <Field label={t(rows?.length ? 'Add another domain' : 'Domain')}><Input required maxLength={200} placeholder={kind === 'website' ? 'yourcompany.in' : 'offers.yourcompany.in'} value={host} onChange={(e) => setHost(e.target.value)} /></Field>
          <Button type="submit" disabled={busy}>{t('Add domain')}</Button>
        </form>
      </div>
    </Card>
  );
}
