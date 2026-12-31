'use client';

import { Badge, Button, Input, Select } from '@/components/ui';
import { ago, CHANNEL, FILTERS, KIND, type ChatRow, type Filter, type Label } from '@/lib/chats';
import { t } from '@/lib/i18n';

export interface ListView { view: 'all' | 'mine' | 'unassigned'; filter: Filter; channel: string; label: string; q: string }

/** The chats on the left, with search and filters. */
export function ChatList({ v, set, rows, labels, open, onOpen, onStart }: { v: ListView; set: (x: Partial<ListView>) => void; rows: ChatRow[] | null; labels: Label[]; open: string | null; onOpen: (r: ChatRow) => void; onStart?: () => void }) {
  return (
    <div className="card inbox-list">
      <div className="flex flex-wrap items-center gap-1">
        {(['all', 'mine', 'unassigned'] as const).map((x) => <button key={x} type="button" aria-pressed={v.view === x} className={`chip sm ${v.view === x ? 'on' : ''}`} onClick={() => set({ view: x })}>{x === 'all' ? t('All') : x === 'mine' ? t('Mine') : t('Unassigned')}</button>)}
        {onStart && <Button size="sm" className="ml-auto" onClick={onStart}>{t('New chat')}</Button>}
      </div>
      <Input className="mt-2" placeholder={t('Search name, number or words')} aria-label={t('Search chats')} value={v.q} onChange={(e) => set({ q: e.target.value })} />
      <div className="my-2 grid grid-cols-2 gap-2">
        <Select aria-label={t('State')} value={v.filter} onChange={(e) => set({ filter: e.target.value as Filter })} options={Object.entries(FILTERS).map(([k, l]) => [k, t(l)])} />
        <Select aria-label={t('Channel')} value={v.channel} onChange={(e) => set({ channel: e.target.value })} options={[['all', t('All channels')], ...Object.entries(CHANNEL)]} />
        {labels.length > 0 && <Select className="col-span-2" aria-label={t('Label')} value={v.label} onChange={(e) => set({ label: e.target.value })} options={[['', t('All labels')], ...labels.map((l) => [l.id, l.name] as [string, string])]} />}
      </div>
      {rows && !rows.length && <p className="text-sm text-muted-foreground">{t('No chats here yet.')}</p>}
      {rows?.map((r) => (
        <button key={r.id} type="button" className={`conv ${open === r.id ? 'on' : ''}`} onClick={() => onOpen(r)}>
          <span className="flex items-center justify-between gap-2"><b className="conv-name">{r.name}{r.channel !== 'whatsapp' && <span className={`badge conv-web ch-${r.channel}`}>{CHANNEL[r.channel] ?? r.channel}</span>}</b><span className="shrink-0 text-xs text-muted-foreground">{ago(r.lastMessageAt)}</span></span>
          <span className="flex items-center justify-between gap-2"><span className="small muted conv-name">{r.last?.direction === 'out' ? `${t('You')}: ` : ''}{r.last?.body ?? (r.last?.type ? t(KIND[r.last.type] ?? '') : '')}</span>{r.unread > 0 && <span className="tab-count">{r.unread}</span>}</span>
          {(r.waitingSince || r.labelIds.length > 0) && <span className="mt-1 flex flex-wrap gap-1">{r.waitingSince && r.status === 'open' && <Badge tone="warn">{t('Waiting: {time}', { time: ago(r.waitingSince) })}</Badge>}{r.labelIds.map((id) => labels.find((l) => l.id === id)).filter((l) => !!l).map((l) => <LabelTag key={l.id} l={l} />)}</span>}
        </button>
      ))}
    </div>
  );
}

export const LabelTag = ({ l }: { l: Label }) => <span className="inline-flex items-center gap-1 rounded-full border border-solid border-border px-2 text-xs"><span className="size-2 rounded-full" style={{ background: l.color }} />{l.name}</span>;
