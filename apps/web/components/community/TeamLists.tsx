'use client';

import Link from 'next/link';
import { useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, DataTable, Input, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';
import { useApi } from '@/lib/query';
import type { MeRow } from './types';

type Run = (fn: () => Promise<unknown>, done?: string) => Promise<void>;
interface Member extends MeRow { id: string; blocked: boolean; joinedAt: string; wrote: number; customer: { id: string; name: string; code: string } | null }
interface Report { postId: string; commentId: string | null; name: string | null; text: string; hidden: boolean; reasons: string[]; at: string }

/** Members with their real names, which only the team sees. */
export function Members({ path, run }: { path: string; run: Run }) {
  const [q, setQ] = useState('');
  const { data, error } = useApi<Member[]>(`${path}/members${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`);
  const block = async (m: Member) => { if (m.blocked || (await askConfirm(t('Block {name}? They can no longer open this community. What they wrote stays until you hide it.', { name: m.customer?.name ?? m.name }), t('Block')))) await run(() => api(`/api/v1/community/members/${m.id}`, { method: 'PATCH', body: { blocked: !m.blocked } })); };
  return (
    <Card title={t('Members')} actions={<Input type="search" className="w-44" aria-label={t('Find by the name others see')} placeholder={t('Find by the name others see')} value={q} onChange={(e) => setQ(e.target.value)} />}>
      <Message kind="error">{error?.message}</Message>
      <DataTable rows={data ?? (error ? [] : null)} rowKey={(m) => m.id} empty={t('Nobody has come in yet. Customers find the community in their portal.')} columns={[
        { key: 'name', label: t('Name'), render: (m) => <>{m.customer ? <Link href={`/app/customers/${m.customer.id}`}>{m.customer.name}</Link> : m.name}{m.blocked && <> <Badge tone="bad">{t('Blocked')}</Badge></>}<div className="text-xs text-muted-foreground">{t('Shown as {name}', { name: m.name })}</div></> },
        { key: 'points', label: t('Points earned'), align: 'right', render: (m) => m.points },
        { key: 'streak', label: t('Days in a row'), align: 'right', render: (m) => m.streak },
        { key: 'wrote', label: t('Posts and comments'), align: 'right', render: (m) => m.wrote },
        { key: 'since', label: t('Member since'), render: (m) => istWhen(m.joinedAt) },
        { key: 'go', label: '', align: 'right', render: (m) => <Button size="sm" variant="ghost" onClick={() => block(m)}>{m.blocked ? t('Let in again') : t('Block')}</Button> },
      ]} />
    </Card>
  );
}

/** What members reported and nobody has decided yet. */
export function Reported({ path, run }: { path: string; run: Run }) {
  const { data, error } = useApi<Report[]>(`${path}/reports`);
  const decide = (r: Report, keep: boolean) => run(() => api(`${path}/reports`, { method: 'POST', body: { postId: r.postId, commentId: r.commentId, keep } }), keep ? t('It stays. The same members cannot report it again.') : t('It is hidden for everybody.'));
  return (
    <Card title={t('Reported')}>
      <Message kind="error">{error?.message}</Message>
      {!data ? !error && <p>{t('Loading…')}</p> : !data.length ? <p className="m-0 text-muted-foreground">{t('Nothing to look at.')}</p> : (
        <ul className="m-0 flex list-none flex-col gap-4 p-0">
          {data.map((r) => (
            <li key={r.commentId ?? r.postId} className="rounded-lg border border-solid border-border p-3 text-sm">
              <div className="mb-1 flex flex-wrap items-center gap-2"><b>{r.name ?? t('Team')}</b><Badge tone="grey">{r.commentId ? t('Comment') : t('Post')}</Badge>{r.hidden && <Badge tone="warn">{t('Hidden until you decide')}</Badge>}</div>
              <p className="m-0 max-h-40 overflow-y-auto break-words whitespace-pre-wrap">{r.text || t('Only a photo')}</p>
              <p className="m-0 mt-2 text-muted-foreground">{t('Reported by {n}', { n: r.reasons.length })}: {r.reasons.join(' · ')}</p>
              <div className="mt-2 flex gap-2"><Button size="sm" variant="outline" onClick={() => decide(r, true)}>{t('Let it stay')}</Button><Button size="sm" variant="danger" onClick={() => decide(r, false)}>{t('Hide it')}</Button></div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
