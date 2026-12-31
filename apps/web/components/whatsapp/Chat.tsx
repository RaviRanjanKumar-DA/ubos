'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChatShop } from '@/components/whatsapp-shop/ChatShop';
import { askConfirm } from '@/components/Dialogs';
import { Button, Message, Select } from '@/components/ui';
import { api, ApiError, apiUpload } from '@/lib/api';
import { sendable, timeline, withOlder, type Msg, type QuickReply, type Template, type Thread } from '@/lib/chats';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useLive } from '@/lib/live';
import { Bubble, time } from './Bubble';
import { Composer } from './Composer';

export type { Template, Thread } from '@/lib/chats';

/** One chat: messages and private notes (live), files, reactions, the reply box inside WhatsApp's 24 hours, approved templates after it. */
export function ChatThread({ id, workspace, onChange, onThread }: { id: string; workspace?: string | null; onChange?: () => void; onThread?: (th: Thread) => void }) {
  const [now, setNow] = useState<Thread | null>(null), [old, setOld] = useState<Thread | null>(null), [templates, setTemplates] = useState<Template[]>([]), [quick, setQuick] = useState<QuickReply[]>([]);
  const [tpl, setTpl] = useState(''), [answers, setAnswers] = useState<Msg | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const end = useRef<HTMLDivElement>(null), tell = useRef(onThread), base = `/api/v1/conversations/${id}`;
  useEffect(() => { tell.current = onThread; });
  const ask = useCallback(<T,>(path: string, opts: { method?: string; body?: unknown } = {}) => api<T>(path, { ...opts, ...(workspace ? { workspace } : {}) }), [workspace]);
  const load = useCallback(() => ask<Thread>(`/api/v1/conversations/${id}`).then((x) => { setNow(x); tell.current?.(x); }).catch((e) => setErr(errorText(e))), [id, ask]);
  useEffect(() => { void load(); ask<{ templates: Template[] }>('/api/v1/message-templates').then((r) => setTemplates(sendable(r.templates))).catch(() => setTemplates([])); ask<QuickReply[]>('/api/v1/quick-replies').then(setQuick).catch(() => setQuick([])); }, [load, ask]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [now?.messages.length, now?.notes.length]);
  useLive((e) => { if (e.conversationId === id) void load(); });

  async function run(fn: () => Promise<unknown>) {
    setBusy(true); setErr('');
    let ok = true;
    try { await fn(); } catch (e) { ok = false; setErr(errorText(e)); }
    await load(); onChange?.(); setBusy(false);
    return ok;
  }
  const post = (path: string, body: unknown) => ask(`${base}/${path}`, { method: 'POST', body });
  if (!now) return err ? <Message kind="error">{err}</Message> : <div className="text-sm text-muted-foreground">{t('Loading…')}</div>;
  const th = withOlder(now, old), wa = !th.channel || th.channel === 'whatsapp', lines = timeline(th), near = new Set(th.messages.slice(-30).map((m) => m.id));
  const older = () => run(async () => { const first = th.messages[0]; setOld(withOlder(th, await ask<Thread>(`${base}?before=${encodeURIComponent(first.at)}`).then((o) => ({ ...o, messages: o.messages }))) as Thread); });
  const removeNote = async (noteId: string) => { if (await askConfirm(t('Delete this note?'))) { setOld((o) => o && { ...o, notes: o.notes.filter((n) => n.id !== noteId) }); await run(() => ask(`${base}/notes/${noteId}`, { method: 'DELETE' })); } };
  const chosen = templates.find((x) => x.id === tpl);
  return (
    <div className="chat">
      <div className="chat-msgs">
        {th.more && <div className="text-center"><Button size="sm" variant="ghost" disabled={busy} onClick={() => void older()}>{t('Show older messages')}</Button></div>}
        {lines.map(({ m, n }) => (n ? (
          <div key={n.id} className="self-center rounded-md bg-warn-bg px-3 py-2 text-sm"><div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{n.body}</div><div className="bubble-meta">{t('Private note')} · {n.by ? `${n.by} · ` : ''}{time(n.at)}{n.mine && <button type="button" className="ml-1 cursor-pointer border-0 bg-transparent p-0 text-xs text-muted-foreground underline" onClick={() => void removeNote(n.id)}>{t('Delete')}</button>}</div></div>
        ) : <Bubble key={m!.id} chatId={id} m={m!} last={near.has(m!.id)} workspace={workspace} {...(wa && m!.direction === 'in' && th.windowOpen && !th.optedOut ? { onAnswer: () => setAnswers(m), onReact: (emoji: string) => void run(() => post('react', { messageId: m!.id, emoji })) } : {})} />))}
        <div ref={end} />
      </div>
      <Message kind="error">{err}</Message>
      {wa && <ChatShop key={id} id={id} open={th.windowOpen && !th.optedOut} tick={th.messages.length} onChange={() => { void load(); onChange?.(); }} />}
      {th.replyMode === 'human_agent' && <Message>{t('More than 24 hours since the customer’s last message: replies now go with Meta’s “human agent” tag (allowed for 7 days). Answer personally, no offers.')}</Message>}
      {th.optedOut && <Message>{t('This customer opted out of WhatsApp messages (replied STOP).')}</Message>}
      {!th.windowOpen && !th.optedOut && (wa ? (
        <div className="mb-2 flex flex-col gap-2">
          <Message>{t('More than 24 hours since the customer’s last message. WhatsApp allows only an approved template now.')}</Message>
          {th.leadId ? (
            <div className="flex flex-wrap items-center gap-2">
              <Select className="min-w-48 flex-1" aria-label={t('Template')} value={tpl} onChange={(e) => setTpl(e.target.value)} options={[['', templates.length ? t('Choose a template…') : t('No templates yet')], ...templates.map((x) => [x.id, x.name] as [string, string])]} />
              <Button disabled={busy || !tpl} onClick={() => void run(async () => { await api(`/api/v1/leads/${th.leadId}/whatsapp/template`, { method: 'POST', body: { templateId: tpl }, ...(th.workspaceId ? { workspace: th.workspaceId } : {}) }); setTpl(''); })}>{t('Send template')}</Button>
            </div>
          ) : <div className="text-sm text-muted-foreground">{t('Put this chat on a lead first.')}</div>}
          {chosen && <div className="whitespace-pre-wrap text-sm text-muted-foreground">{chosen.body}</div>}
        </div>
      ) : <Message>{t('More than 7 days since the customer’s last message. Meta allows no reply until they write again.')}</Message>)}
      <Composer key={`${id}${th.windowOpen}`} th={th} quick={quick} answers={answers} onClear={() => setAnswers(null)} busy={busy}
        onText={(text) => run(() => post('messages', { text, ...(answers ? { answers: answers.id } : {}) }))} onNote={(body) => run(() => post('notes', { body }))}
        onFile={(f, caption) => run(() => apiUpload(`${base}/file?${new URLSearchParams({ name: f.name, ...(caption ? { caption } : {}), ...(answers ? { answers: answers.id } : {}) })}`, new Blob([f], { type: 'application/octet-stream' }), workspace ?? undefined))} />
    </div>
  );
}

/** The WhatsApp tab on a lead: its chat, or a template to start one. */
export function LeadWhatsApp({ leadId, workspace }: { leadId: string; workspace: string }) {
  const [s, setS] = useState<{ connected: boolean; conversationId: string | null; optedOut: boolean; hasNumber: boolean } | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [tpl, setTpl] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(() => api<typeof s>(`/api/v1/leads/${leadId}/whatsapp`, { workspace }).then(setS).catch(() => setS(null)), [leadId, workspace]);
  useEffect(() => { load(); api<{ templates: Template[] }>('/api/v1/message-templates', { workspace }).then((r) => setTemplates(sendable(r.templates))).catch(() => setTemplates([])); }, [load, workspace]);
  if (!s) return <p className="small muted">WhatsApp is not available for this lead.</p>;
  if (!s.connected) return <p className="small muted">WhatsApp is not connected yet (Integrations → WhatsApp Cloud API).</p>;
  if (s.conversationId) return <ChatThread id={s.conversationId} workspace={workspace} />;
  if (!s.hasNumber) return <p className="small muted">This lead has no mobile number.</p>;
  if (s.optedOut) return <p className="small muted">This customer opted out of WhatsApp messages.</p>;
  return (
    <div>
      <p className="small muted" style={{ marginTop: 0 }}>No chat yet. WhatsApp only lets a business start a chat with an approved template.</p>
      {err && <div className="error">{err}</div>}
      <div className="row" style={{ flexWrap: 'nowrap', maxWidth: 520 }}>
        <select className="input" value={tpl} onChange={(e) => setTpl(e.target.value)} aria-label="Template"><option value="">{templates.length ? 'Choose a template…' : 'No templates yet'}</option>{templates.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <button className="btn" disabled={!tpl} onClick={async () => { setErr(''); try { await api(`/api/v1/leads/${leadId}/whatsapp/template`, { method: 'POST', body: { templateId: tpl }, workspace }); load(); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); } }}>Send template</button>
      </div>
    </div>
  );
}
