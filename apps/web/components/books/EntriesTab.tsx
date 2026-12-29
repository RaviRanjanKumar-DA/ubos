'use client';

import { useState } from 'react';
import { EntryForm } from './EntryForm';
import { askText } from '@/components/Dialogs';
import { Badge, Button, DataTable, Message } from '@/components/ui';
import { amount, BOOKS, books, dayText, drCr, type BooksOpen, type Entry } from '@/lib/books';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { ENTRY_KINDS } from '@ubos/shared';

export function EntriesTab({ home, reload, first }: { home: BooksOpen; reload: () => void; first?: string }) {
  const [page, setPage] = useState(1), [open, setOpen] = useState(home.mayManage && !!first), [err, setErr] = useState(''), [note, setNote] = useState('');
  const { data: d, error, refetch } = useApi<{ total: number; pages: number; rows: Entry[] }>(`${BOOKS}/entries?page=${page}`), name = (code: string) => { const a = home.accounts.find((x) => x.code === code); return a ? (a.own ? a.name : t(a.name)) : code; };
  const undo = async (e: Entry) => {
    const reason = await askText(t('Why is entry {number} cancelled? It stays in the list with this reason.', { number: e.number }));
    if (!reason) return;
    setErr(''); try { await books(`/entries/${e.id}/void`, 'POST', { reason }); setNote(t('Cancelled.')); refetch(); reload(); } catch (x) { setErr(errorText(x)); }
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><p className="m-0 text-sm text-muted">{t('Only what UBOS cannot know belongs here. Bills, payments, expenses, purchases and salaries are already in the books.')}</p>{home.mayManage && <Button className="shrink-0 self-start" onClick={() => setOpen(true)}>{t('New entry')}</Button>}</div>
      <Message kind="error">{err || error?.message}</Message><Message kind="notice">{note}</Message>
      <DataTable rows={d?.rows ?? null} rowKey={(x) => x.id} empty={t('No entries yet.')} columns={[
        { key: 'number', label: t('Number'), render: (x) => <div className="whitespace-nowrap">{x.number}<div className="text-xs text-muted">{dayText(x.day)}</div></div> },
        { key: 'what', label: t('What'), render: (x) => <div className="min-w-40">{t(ENTRY_KINDS[x.kind])} {x.isVoided && <Badge tone="bad">{t('Cancelled')}</Badge>}<div className="text-xs text-muted">{t(x.note)}{x.isVoided && ` · ${x.voidedBy ?? ''}: ${t(x.voidReason ?? '')}`}</div></div> },
        { key: 'lines', label: t('Accounts'), render: (x) => (x.stockPaise !== null ? amount(x.stockPaise) : <div className={`flex min-w-56 flex-col gap-0.5 text-sm ${x.isVoided ? 'line-through opacity-60' : ''}`}>{x.lines.map((l) => <div key={l.a} className={`flex justify-between gap-4 ${l.p < 0 ? 'pl-4 text-muted' : ''}`}><span>{name(l.a)}</span><span className="whitespace-nowrap tabular-nums">{drCr(l.p)}</span></div>)}</div>) },
        { key: 'by', label: t('By'), render: (x) => <>{x.createdBy}{x.fromBank && <div className="text-xs text-muted">{t('from the bank statement')}</div>}</> },
        { key: 'do', label: '', align: 'right', render: (x) => (home.mayManage && !x.isVoided && !(home.closedOn && x.day <= home.closedOn) ? <Button size="sm" variant="ghost" onClick={() => void undo(x)}>{t('Cancel it')}</Button> : null) },
      ]} />
      {!!d && d.pages > 1 && <div className="flex items-center gap-3 text-sm"><Button size="sm" variant="outline" disabled={page < 2} onClick={() => setPage(page - 1)}>{t('Back')}</Button>{page} / {d.pages}<Button size="sm" variant="outline" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>{t('Next')}</Button></div>}
      {open && <EntryForm home={home} first={first === 'stock' ? 'stock' : 'in'} onClose={() => setOpen(false)} onDone={(n) => { setOpen(false); setNote(t('Entry {number} is saved.', { number: n })); refetch(); reload(); }} />}
    </div>
  );
}
