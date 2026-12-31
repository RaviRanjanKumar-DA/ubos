'use client';

import { useState } from 'react';
import Link from 'next/link';
import { isMediaHeader, waBlanks, WA_CATEGORIES, WA_QUALITY, WA_STATUS } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { StackCard } from '@/components/StackCard';
import { Badge, Button, Empty, Message, type Tone } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { WA_API, waApi, type Say, type TemplatesView, type WaTemplateRow } from '@/lib/whatsapp-crm';
import { FillsForm } from './FillsForm';
import { TemplateForm } from './TemplateForm';

const TONE: Record<string, Tone> = { approved: 'ok', pending: 'warn', rejected: 'bad', paused: 'bad', disabled: 'bad', draft: 'grey' };
const canFill = (r: WaTemplateRow) => r.status === 'approved' && (r.blanks > 0 || isMediaHeader(r.extras.header) || waBlanks(r.extras.header?.text ?? '') > 0 || !!r.extras.buttons?.some((b) => /\{\{1\}\}$/.test(b.url ?? '')));

/** The WhatsApp templates: written here, approved by Meta, with their state. */
export function Templates({ say }: { say: Say }) {
  const list = useApi<TemplatesView>(`${WA_API}/templates`), [open, setOpen] = useState<{ row: WaTemplateRow | null; how: 'edit' | 'fill' } | null>(null), [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<string>) => { setBusy(true); try { say({ kind: 'notice', text: await job() }); } catch (e) { say({ kind: 'error', text: errorText(e) }); } setBusy(false); void list.refetch(); };
  const done = (text: string) => { setOpen(null); say({ kind: 'notice', text }); void list.refetch(); };
  const sync = () => run(async () => { const r = await waApi<{ added: number; changed: number }>('/templates/sync'); return t('Read from Meta: {added} new, {changed} checked.', r); });
  const remove = async (r: WaTemplateRow) => { if (await askConfirm(r.atMeta ? t('Delete “{name}” here and at Meta? The name cannot be used again for 30 days.', { name: r.name }) : t('Delete “{name}”?', { name: r.name }))) await run(async () => { await waApi(`/templates/${r.id}`, 'DELETE'); return t('Deleted.'); }); };
  if (open) return open.how === 'fill' ? <FillsForm row={open.row!} onDone={done} onClose={() => setOpen(null)} /> : <TemplateForm row={open.row} onDone={done} onClose={() => setOpen(null)} />;
  const d = list.data;
  return (
    <StackCard title={t('WhatsApp templates')} actions={<div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy || !d?.connected} onClick={() => void sync()}>{t('Read from Meta')}</Button><Button size="sm" onClick={() => setOpen({ row: null, how: 'edit' })}>{t('New template')}</Button></div>}>
      <p className="m-0 text-sm text-muted-foreground">{t('WhatsApp lets a business write first, or write to many people, only with a template that Meta approved.')}</p>
      <Message kind="error">{list.error?.message}</Message>
      {d && !d.connected && <Message kind="error">{t('WhatsApp is not connected yet.')} <Link href="/app/integrations">{t('Open Integrations')}</Link></Message>}
      {d && !d.templates.length && <Empty>{t('No templates yet. Write the first one, or read them from Meta.')}</Empty>}
      <ul className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-3 p-0 lg:grid-cols-2">{d?.templates.map((r) => (
        <li key={r.id} className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2"><b className="min-w-0 break-all">{r.name}</b><Badge tone={TONE[r.status]}>{t(WA_STATUS[r.status] ?? r.status)}</Badge>{r.quality && r.quality !== 'UNKNOWN' && <Badge tone={r.quality === 'GREEN' ? 'ok' : r.quality === 'RED' ? 'bad' : 'warn'}>{t('Quality')}: {t(WA_QUALITY[r.quality as keyof typeof WA_QUALITY] ?? r.quality)}</Badge>}<span className="text-muted-foreground">{r.language} · {t(WA_CATEGORIES[r.category as keyof typeof WA_CATEGORIES] ?? r.category)}</span></div>
          <p className="m-0 line-clamp-4 whitespace-pre-wrap break-words">{r.body}</p>
          {r.statusReason && <p className="m-0 text-bad">{t(r.statusReason)}</p>}
          {r.status === 'approved' && r.cannotSend && <p className="m-0 text-bad">{t(r.cannotSend)}</p>}
          <div className="mt-auto flex flex-wrap gap-2">
            {canFill(r) && <Button size="sm" variant="outline" onClick={() => setOpen({ row: r, how: 'fill' })}>{t('Fill the blanks')}</Button>}
            {r.status !== 'pending' && r.status !== 'disabled' && r.category !== 'authentication' && !r.extras.cannot?.length && <Button size="sm" variant="outline" onClick={() => setOpen({ row: r, how: 'edit' })}>{t('Change')}</Button>}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(r)}>{t('Delete')}</Button>
          </div>
        </li>
      ))}</ul>
    </StackCard>
  );
}
