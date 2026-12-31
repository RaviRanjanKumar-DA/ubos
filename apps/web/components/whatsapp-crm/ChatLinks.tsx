'use client';

import { useState } from 'react';
import { useShell } from '@/components/AppShell';
import { askConfirm } from '@/components/Dialogs';
import { UpiQr } from '@/components/pos/UpiQr';
import { StackCard } from '@/components/StackCard';
import { Button, Empty, Field, Input, Message } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { WA_API, waApi, type LinksView, type Say } from '@/lib/whatsapp-crm';

/** Links and QR codes that open a WhatsApp chat with us, and how many chats each brought. */
export function ChatLinks({ say, onNumber }: { say: Say; onNumber: () => void }) {
  const { version, me } = useShell(), view = useApi<LinksView>(`${WA_API}/links`, { deps: [version] }), d = view.data, [f, setF] = useState({ name: '', text: '' }), [busy, setBusy] = useState(false), [qr, setQr] = useState<string | null>(null);
  const run = async (job: () => Promise<unknown>, ok: string) => { setBusy(true); try { await job(); say({ kind: 'notice', text: ok }); void view.refetch(); } catch (e) { say({ kind: 'error', text: errorText(e) }); } setBusy(false); };
  return (
    <StackCard title={t('Chat links and QR codes')}>
      <p className="m-0 text-sm text-muted-foreground">{t('Put a link on your website, Instagram or bill, or print its QR code for the shop. The customer presses Send, and you see where they came from.')}</p>
      <Message kind="error">{view.error?.message}</Message>
      {d && !d.phone && <Message kind="error">{t('UBOS does not know your WhatsApp number yet.')} <Button size="sm" variant="outline" onClick={onNumber}>{t('Ask Meta')}</Button></Message>}
      {me?.currentWorkspaceId ? (
        <form className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]" onSubmit={(e) => { e.preventDefault(); void run(async () => { await waApi('/links', 'POST', f); setF({ name: '', text: '' }); }, t('The link is ready.')); }}>
          <Field label={t('Name')}><Input required minLength={2} maxLength={60} value={f.name} placeholder={t('e.g. Shop poster')} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={t('What the customer’s message says')}><Input required maxLength={300} value={f.text} placeholder={t('Hello, I want to know more')} onChange={(e) => setF({ ...f, text: e.target.value })} /></Field>
          <Button type="submit" disabled={busy}>{t('Make a link')}</Button>
        </form>
      ) : <Message>{t('Choose a business line to make a new link.')}</Message>}
      {d && !d.links.length && <Empty>{t('No links yet.')}</Empty>}
      <ul className="m-0 list-none divide-y divide-border p-0">{d?.links.map((l) => (
        <li key={l.id} className="flex flex-col gap-2 py-3 text-sm">
          <div className="flex flex-wrap items-center gap-2"><b>{l.name}</b><span className="text-muted-foreground">{t('{n} chats', { n: l.chats })}</span></div>
          {l.url && <code className="break-all text-xs">{l.url}</code>}
          <div className="flex flex-wrap gap-2">
            {l.url && <><Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(l.url!).then(() => say({ kind: 'notice', text: t('Link copied.') }), () => undefined)}>{t('Copy the link')}</Button><Button size="sm" variant="outline" onClick={() => setQr(qr === l.id ? null : l.id)}>{t('QR code')}</Button></>}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void askConfirm(t('Put this link away? Chats that come through it are no longer counted.')).then((yes) => { if (yes) void run(() => waApi(`/links/${l.id}`, 'DELETE'), t('Put away.')); })}>{t('Put away')}</Button>
          </div>
          {qr === l.id && l.url && <div><UpiQr text={l.url} size={200} label={t('QR code of {name}', { name: l.name })} /></div>}
        </li>
      ))}</ul>
    </StackCard>
  );
}
