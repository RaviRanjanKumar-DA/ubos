'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useShell } from '@/components/AppShell';
import { ChatThread } from '@/components/whatsapp/Chat';
import { Message } from '@/components/ui';
import { api } from '@/lib/api';
import type { ChatRow, Filter, Label, Thread } from '@/lib/chats';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import { ChatHead } from './ChatHead';
import { ChatList, type ListView } from './ChatList';
import { MakeLead } from './MakeLead';
import { StartChat } from './StartChat';

/** The list of chats and the open one. Both follow new messages by themselves. */
export function Chats({ first, start }: { first: string | null; start: Filter }) {
  const { can, version, me } = useShell(), [v, setV] = useState<ListView>({ view: 'all', filter: start, channel: 'all', label: '', q: '' });
  const [rows, setRows] = useState<ChatRow[] | null>(null), [open, setOpen] = useState<string | null>(first), [thread, setThread] = useState<Thread | null>(null), [people, setPeople] = useState<{ id: string; name: string }[]>([]), [labels, setLabels] = useState<Label[]>([]);
  const [show, setShow] = useState<'lead' | 'start' | null>(null), [err, setErr] = useState('');
  const load = useCallback(() => api<ChatRow[]>(`/api/v1/conversations?${new URLSearchParams({ view: v.view, channel: v.channel, filter: v.filter, ...(v.label ? { label: v.label } : {}), ...(v.q.trim() ? { q: v.q.trim() } : {}) })}`).then(setRows).catch(() => setRows([])), [v]);
  useEffect(() => { const timer = setTimeout(load, v.q ? 250 : 0); return () => clearTimeout(timer); }, [load, v.q, version]);
  useEffect(() => { if (can('crm.lead.assign')) api<{ id: string; name: string }[]>('/api/v1/users').then(setPeople).catch(() => setPeople([])); if (can('crm.lead.view')) api<Label[]>('/api/v1/labels').then(setLabels).catch(() => setLabels([])); }, [can, version]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLive((e) => { if (!e.type.startsWith('message.')) return; if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(load, 500); });
  // The open chat may not be in the list (another filter, or a link from a notification).
  const inList = rows?.find((r) => r.id === open), cur = thread?.id === open ? { ...thread, ...inList } : inList;
  const run = (job: () => Promise<unknown>) => { setErr(''); return job().then(() => load()).catch((e) => setErr(errorText(e))); };
  const patch = (x: Partial<ChatRow>) => { setThread((th) => th && { ...th, ...x }); setRows((list) => list?.map((r) => (r.id === open ? { ...r, ...x } : r)) ?? null); };
  const act = (path: string, body: unknown) => void run(async () => { await api(`/api/v1/conversations/${open}/${path}`, { method: 'POST', body }); if (path === 'unread') { setOpen(null); return; } patch(path === 'status' ? { status: (body as { status: string }).status } : { assigneeId: (body as { userId: string | null }).userId }); });
  return (
    <div className="inbox">
      <ChatList v={v} set={(x) => setV({ ...v, ...x })} rows={rows} labels={labels} open={open} onOpen={(r) => { setErr(''); setOpen(r.id); setTimeout(load, 800); }} onStart={can('crm.lead.create') && me?.currentWorkspaceId ? () => setShow('start') : undefined} />
      <div className="card inbox-thread">
        <Message kind="error">{err}</Message>
        {!open ? <p className="m-0 text-sm text-muted-foreground">{t('Choose a chat.')}</p> : (
          <>
            {cur && <ChatHead key={open} c={cur} people={people} labels={labels} act={act} onLead={() => setShow('lead')} onLabels={(labelIds) => void run(async () => { patch({ labelIds }); await api(`/api/v1/conversations/${open}/labels`, { method: 'PUT', body: { labelIds } }); })} />}
            <ChatThread key={`t${open}`} id={open} onChange={load} onThread={setThread} />
            {show === 'lead' && cur && <MakeLead id={open} name={cur.name} onClose={() => setShow(null)} onDone={() => { setShow(null); void load(); }} />}
          </>
        )}
        {show === 'start' && <StartChat onClose={() => setShow(null)} onDone={(id) => { setShow(null); setOpen(id); void load(); }} />}
      </div>
    </div>
  );
}
