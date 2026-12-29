'use client';

import { useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, Empty, Field, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';

export interface AppMessage { id: string; title: string; body: string; line: string | null; by: string | null; createdAt: string; withdrawnAt: string | null }

/** Write to everybody who has the app, and see what was sent. */
export function AppMessages({ on, rows, workspaces, reload }: { on: boolean; rows: AppMessage[]; workspaces: { id: string; name: string }[]; reload: () => void }) {
  const blank = { title: '', body: '', workspaceId: '' };
  const [f, setF] = useState(blank), [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null), [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<unknown>, text: string) => { setBusy(true); setMsg(null); try { await work(); setMsg({ kind: 'notice', text }); reload(); } catch (e) { setMsg({ kind: 'error', text: errorText(e) }); } setBusy(false); };
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const line = workspaces.find((w) => w.id === f.workspaceId)?.name;
    if (!(await askConfirm(line ? t('Send this to the customers of {name}?', { name: line }) : t('Send this to all your customers?'), t('Send')))) return;
    await run(async () => { await api('/api/v1/own-app/messages', { method: 'POST', body: { title: f.title, body: f.body, workspaceId: f.workspaceId || null } }); setF(blank); }, t('Sent. Phones with notifications show it within a minute or two.'));
  };
  return (
    <Card title={t('Messages to your customers')}>
      <form onSubmit={send} className="flex flex-col gap-3">
        <Field label={t('Title')}><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={2} maxLength={60} placeholder={t('e.g. Closed on Friday')} /></Field>
        <Field label={t('Message')} hint={t('Every customer sees it under News in the portal. Do not write anything here that is meant for one person.')}><textarea className="input" rows={3} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required minLength={2} maxLength={500} /></Field>
        {workspaces.length > 1 && <Field label={t('Who gets it?')}><Select value={f.workspaceId} onChange={(e) => setF({ ...f, workspaceId: e.target.value })} options={[['', t('All customers')], ...workspaces.map((w): [string, string] => [w.id, w.name])]} /></Field>}
        <Message kind={msg?.kind ?? 'notice'}>{msg?.text}</Message>
        <div><Button type="submit" disabled={busy || !on}>{t('Send')}</Button>{!on && <span className="ml-3 text-sm text-muted">{t('Switch the app on first.')}</span>}</div>
      </form>
      {!rows.length ? <Empty>{t('Nothing sent yet.')}</Empty> : (
        <ul className="m-0 mt-4 flex list-none flex-col gap-3 p-0">
          {rows.map((m) => (
            <li key={m.id} className="flex flex-wrap items-start justify-between gap-2 border-0 border-t border-solid border-line pt-3">
              <div className="min-w-0 flex-1 basis-52"><b className={m.withdrawnAt ? 'line-through' : ''}>{m.title}</b><p className="m-0 whitespace-pre-line break-words">{m.body}</p><span className="text-sm text-muted">{[istWhen(m.createdAt), m.line ?? t('All customers'), m.by].filter(Boolean).join(' · ')}</span></div>
              {m.withdrawnAt ? <Badge>{t('Taken back')}</Badge> : <Button size="sm" variant="ghost" disabled={busy} onClick={async () => { if (await askConfirm(t('Take this message back? It goes from the portal. A notification that is already on a phone stays there.'), t('Take it back'))) await run(() => api(`/api/v1/own-app/messages/${m.id}/withdraw`, { method: 'POST' }), t('The message is taken back.')); }}>{t('Take it back')}</Button>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
