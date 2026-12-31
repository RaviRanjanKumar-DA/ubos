'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useShell } from '@/components/AppShell';
import { Badge, Button, Select } from '@/components/ui';
import type { ChatRow, Label } from '@/lib/chats';
import { t } from '@/lib/i18n';
import { LabelTag } from './ChatList';

/** Above a chat: who it is, where they came from, whose chat it is, labels, close and mark as not read. */
export function ChatHead({ c, people, labels, act, onLabels, onLead }: { c: ChatRow; people: { id: string; name: string }[]; labels: Label[]; act: (path: string, body: unknown) => void; onLabels: (ids: string[]) => void; onLead: () => void }) {
  const { can } = useShell(), [picking, setPicking] = useState(false), mine = labels.filter((l) => c.labelIds.includes(l.id)), web = c.cameFrom?.url && /^https:\/\//.test(c.cameFrom.url) ? c.cameFrom.url : null;
  return (
    <div className="mb-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2"><b>{c.name}</b>{c.phone && c.phone !== c.name && <span className="text-sm text-muted-foreground">{c.phone}</span>}{c.status === 'closed' && <Badge tone="grey">{t('Closed')}</Badge>}{c.leadId ? <Link className="text-sm" href={`/app/leads/${c.leadId}`}>{t('Open lead')}</Link> : can('crm.lead.create') && <Button size="sm" variant="outline" onClick={onLead}>{t('Create lead')}</Button>}</div>
        <div className="flex flex-wrap items-center gap-1.5">
          {can('crm.lead.assign') ? <Select className="w-44" aria-label={t('Assigned to')} value={c.assigneeId ?? ''} onChange={(e) => act('assign', { userId: e.target.value || null })} options={[['', t('Unassigned')], ...people.map((p) => [p.id, p.name] as [string, string])]} /> : <span className="text-sm text-muted-foreground">{c.assigneeName ?? t('Unassigned')}</span>}
          <Button size="sm" variant="ghost" onClick={() => act('unread', {})}>{t('Mark as not read')}</Button>
          <Button size="sm" variant="ghost" onClick={() => act('status', { status: c.status === 'open' ? 'closed' : 'open' })}>{c.status === 'open' ? t('Close') : t('Reopen')}</Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        {c.cameFrom && <span className="text-muted-foreground">{c.cameFrom.kind === 'ad' ? t('Came from the advertisement') : t('Came through the link')}: {web ? <a href={web} target="_blank" rel="noreferrer noopener">{c.cameFrom.headline ?? web}</a> : c.cameFrom.headline}</span>}
        {mine.map((l) => <LabelTag key={l.id} l={l} />)}
        {labels.length > 0 && <Button size="sm" variant="ghost" aria-expanded={picking} onClick={() => setPicking(!picking)}>{t('Labels')}</Button>}
      </div>
      {picking && <div className="flex flex-wrap gap-1.5">{labels.map((l) => { const on = c.labelIds.includes(l.id); return <button key={l.id} type="button" aria-pressed={on} className={`chip sm ${on ? 'on' : ''}`} onClick={() => onLabels(on ? c.labelIds.filter((x) => x !== l.id) : [...c.labelIds, l.id])}>{l.name}</button>; })}</div>}
    </div>
  );
}
