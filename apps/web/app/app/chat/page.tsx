'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { askConfirm, askText } from '@/components/Dialogs';
import { Icon } from '@/components/Icon';
import { useShell } from '@/components/AppShell';
import { api, ApiError, API_URL, session } from '@/lib/api';
import { useLive } from '@/lib/live';
import { CHAT_MAX_FILE_BYTES, findMentions } from '@ubos/shared';

interface Channel {
  id: string; kind: 'workspace' | 'team' | 'group' | 'dm' | 'record'; name: string | null; topic: string | null; recordType: string | null; recordId: string | null;
  otherUserId: string | null; isArchived: boolean; isOwner: boolean; unread: number; mentions: number; lastMessageAt: string | null;
  last: { kind: string; text: string; mine: boolean; at: string } | null;
}
interface Msg {
  id: string; kind: 'text' | 'file' | 'meeting' | 'system'; userId: string; user: string; at: string; editedAt: string | null; removed: boolean; body: string | null;
  mentions: { id: string; name: string }[]; file: { name: string; mime: string; bytes: number } | null; meetingUrl: string | null;
  replyTo: { id: string; user: string; body: string | null } | null; mine: boolean;
}
type Person = { id: string; name: string };

const SECTIONS: [string, Channel['kind'][]][] = [['Channels', ['workspace', 'team']], ['Groups', ['group']], ['Direct messages', ['dm']], ['About records', ['record']]];
const istTime = (d: string) => new Date(d).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
const istDay = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
const size = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const recordHref = (c: Channel) => (c.recordType === 'lead' ? `/app/leads/${c.recordId}` : c.recordType === 'customer' ? `/app/customers/${c.recordId}` : `/app/tickets/${c.recordId}`);

/** Fetches a tc file with the session (as a blob URL). */
async function fileUrl(messageId: string) {
  const t = session.get();
  const res = await fetch(`${API_URL}/api/v1/chat/messages/${messageId}/file`, { credentials: 'include', headers: { 'X-Tenant': t?.tenant ?? '' } });
  if (!res.ok) throw new Error('File not available');
  return URL.createObjectURL(await res.blob());
}

export default function ChatRoute() {
  return <Suspense fallback={null}><ChatPage /></Suspense>;
}

function ChatPage() {
  const params = useSearchParams();
  const router = useRouter();
  const { me } = useShell();
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [current, setCurrent] = useState<string | null>(params.get('c'));
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [filter, setFilter] = useState('');
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const [newDm, setNewDm] = useState(false);
  const [members, setMembers] = useState<Person[] | null>(null);
  const [atQuery, setAtQuery] = useState<string | null>(null);
  const listEnd = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const myId = me.user.id;

  const loadChannels = useCallback(() => api<Channel[]>('/api/v1/chat/channels', { noWorkspace: true }).then(setChannels).catch((e) => setErr(e.message)), []);
  const loadMsgs = useCallback(async (id: string, older?: string) => {
    try {
      const r = await api<{ messages: Msg[]; hasMore: boolean }>(`/api/v1/chat/channels/${id}/messages${older ? `?before=${encodeURIComponent(older)}` : ''}`, { noWorkspace: true });
      setMsgs((m) => (older ? [...r.messages, ...m] : r.messages));
      setHasMore(r.hasMore);
      if (!older) {
        await api(`/api/v1/chat/channels/${id}/read`, { method: 'POST', noWorkspace: true }).catch(() => undefined);
        setChannels((cs) => cs?.map((c) => (c.id === id ? { ...c, unread: 0, mentions: 0 } : c)) ?? cs);
        setTimeout(() => listEnd.current?.scrollIntoView({ block: 'end' }), 30);
      }
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not open the chat'); setCurrent(null); }
  }, []);

  useEffect(() => { loadChannels(); api<Person[]>('/api/v1/chat/people', { noWorkspace: true }).then(setPeople).catch(() => setPeople([])); }, [loadChannels]);
  useEffect(() => {
    setMsgs([]); setReplyTo(null); setEditing(null); setMembers(null); setErr('');
    if (current) { loadMsgs(current); router.replace(`/app/chat?c=${current}`); }
  }, [current]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live: another message somewhere → refresh the list; in the open tc → refresh it too.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLive((e) => {
    if (e.type !== 'chat.message') return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { loadChannels(); if (current && e.channelId === current) loadMsgs(current); }, 300);
  });

  const ch = channels?.find((c) => c.id === current) ?? null;
  const shown = useMemo(() => (channels ?? []).filter((c) => !filter || (c.name ?? '').toLowerCase().includes(filter.toLowerCase())), [channels, filter]);
  const atMatches = atQuery !== null ? people.filter((p) => p.id !== myId && p.name.toLowerCase().includes(atQuery.toLowerCase())).slice(0, 6) : [];

  async function send() {
    const body = text.trim();
    if (!body || !current) return;
    setBusy(true);
    try {
      if (editing) await api(`/api/v1/chat/messages/${editing.id}`, { method: 'PATCH', body: { body }, noWorkspace: true });
      else await api(`/api/v1/chat/channels/${current}/messages`, { method: 'POST', body: { body, mentionIds: findMentions(body, people).filter((x) => x !== myId), replyToId: replyTo?.id }, noWorkspace: true });
      setText(''); setReplyTo(null); setEditing(null);
      await loadMsgs(current); loadChannels();
    } catch (e) { setErr(e instanceof ApiError ? e.message : 'Not sent'); }
    setBusy(false);
    box.current?.focus();
  }

  async function upload(f: File) {
    if (!current) return;
    if (f.size > CHAT_MAX_FILE_BYTES) { setErr('Files up to 10 MB can be shared in chat'); return; }
    setBusy(true); setErr('');
    const t = session.get();
    const caption = text.trim();
    const res = await fetch(`${API_URL}/api/v1/chat/channels/${current}/files?name=${encodeURIComponent(f.name)}${caption ? `&caption=${encodeURIComponent(caption.slice(0, 500))}` : ''}`, {
      method: 'PUT', credentials: 'include', body: f, headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-UBOS-CSRF': '1', 'X-Tenant': t?.tenant ?? '' },
    }).catch(() => null);
    if (!res?.ok) setErr((await res?.json().catch(() => ({})))?.message ?? 'Could not share the file');
    else { setText(''); await loadMsgs(current); loadChannels(); }
    setBusy(false);
  }

  function onType(v: string) {
    setText(v);
    const pos = box.current?.selectionStart ?? v.length;
    const m = v.slice(0, pos).match(/@([\p{L} .]{0,30})$/u);
    setAtQuery(m ? m[1] : null);
  }
  function pickMention(p: Person) {
    const pos = box.current?.selectionStart ?? text.length;
    const before = text.slice(0, pos).replace(/@([\p{L} .]{0,30})$/u, `@${p.name} `);
    setText(before + text.slice(pos)); setAtQuery(null); box.current?.focus();
  }

  const title = ch ? (ch.kind === 'workspace' ? `# ${ch.name}` : ch.kind === 'team' ? `# ${ch.name}` : ch.name ?? '') : '';
  let lastDay = '';
  return (
    <div className={`tc ${current ? 'has-current' : ''}`}>
      <aside className="tc-list card">
        <div className="tc-list-head">
          <h1>Team chat</h1>
          <div className="row" style={{ gap: 4 }}>
            <button className="btn sm outline" onClick={() => setNewDm(true)} title="Message one person">+ Message</button>
            <button className="btn sm ghost" onClick={() => setNewGroup(true)} title="Make a group">+ Group</button>
          </div>
        </div>
        <input className="input" placeholder="Find a chat…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Find a tc" />
        {!channels ? <div className="muted small" style={{ padding: 10 }}>Loading…</div> : SECTIONS.map(([label, kinds]) => {
          const rows = shown.filter((c) => kinds.includes(c.kind));
          if (!rows.length) return null;
          return (
            <div key={label} className="tc-sec">
              <div className="tc-sec-title">{label}</div>
              {rows.map((c) => (
                <button key={c.id} className={`tc-item ${c.id === current ? 'on' : ''} ${c.unread ? 'unread' : ''}`} onClick={() => setCurrent(c.id)}>
                  <span className="tc-item-name">{c.kind === 'workspace' || c.kind === 'team' ? '# ' : ''}{c.name}{c.isArchived ? ' (archived)' : ''}</span>
                  {c.last && <span className="tc-item-last small muted">{c.last.mine ? 'You: ' : ''}{c.last.text}</span>}
                  {c.unread > 0 && <span className={`tc-badge ${c.mentions ? 'at' : ''}`}>{c.mentions ? '@' : ''}{c.unread}</span>}
                </button>
              ))}
            </div>
          );
        })}
      </aside>

      <section className="tc-main card">
        {!ch ? (
          <div className="tc-empty muted">
            <Icon name="forum" />
            <p>Pick a tc on the left. Your business lines and team have channels already; start a direct message or a group with <b>+ Message</b> and <b>+ Group</b>. Every lead, customer and ticket has a <b>Team chat</b> button too.</p>
          </div>
        ) : (
          <>
            <div className="tc-head">
              <button className="btn ghost sm tc-back" onClick={() => setCurrent(null)} aria-label="Back to chats"><Icon name="chevron" /></button>
              <div style={{ minWidth: 0, flex: 1 }}>
                <h2>{title}</h2>
                <div className="small muted">
                  {ch.kind === 'workspace' ? 'Everyone in this business line' : ch.kind === 'team' ? 'Everyone in your team' : ch.kind === 'dm' ? 'Direct message' : ch.kind === 'record' ? <>Everyone who can see it · <Link href={recordHref(ch)}>Open the {ch.recordType}</Link></> : ch.topic || 'Group'}
                  {ch.kind === 'group' && <> · <button className="link-btn" onClick={() => api<{ members: Person[] }>(`/api/v1/chat/channels/${ch.id}/members`, { noWorkspace: true }).then((r) => setMembers(r.members))}>Members</button></>}
                </div>
              </div>
              {!ch.isArchived && <button className="btn sm" title="Start a free video meeting (Jitsi) and post the link here" onClick={async () => {
                try {
                  const r = await api<{ meetingUrl: string }>(`/api/v1/chat/channels/${ch.id}/meeting`, { method: 'POST', noWorkspace: true });
                  window.open(r.meetingUrl, '_blank', 'noopener');
                  loadMsgs(ch.id);
                } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
              }}><Icon name="play" className="ic" /> Video meeting</button>}
              {ch.kind === 'group' && <GroupMenu ch={ch} people={people} myId={myId} onDone={(left) => { loadChannels(); if (left) setCurrent(null); else loadMsgs(ch.id); }} />}
            </div>
            {members && (
              <div className="notice small" onClick={() => setMembers(null)}>Members: {members.map((m) => m.name).join(', ')}</div>
            )}
            <div className="tc-msgs">
              {hasMore && <button className="btn sm ghost" style={{ alignSelf: 'center' }} onClick={() => loadMsgs(ch.id, msgs[0]?.at)}>Show older messages</button>}
              {!msgs.length && <p className="muted small" style={{ textAlign: 'center' }}>No messages yet. Say hello!</p>}
              {msgs.map((m) => {
                const day = istDay(m.at);
                const sep = day !== lastDay ? <div className="tc-day" key={`d${m.id}`}><span>{day}</span></div> : null;
                lastDay = day;
                if (m.kind === 'system') return [sep, <div key={m.id} className="tc-system small muted">{m.body}</div>];
                return [sep, (
                  <div key={m.id} className={`tc-msg ${m.mine ? 'mine' : ''} ${m.mentions.some((x) => x.id === myId) ? 'at-me' : ''}`}>
                    <div className="tc-meta small"><b>{m.mine ? 'You' : m.user}</b> <span className="muted">{istTime(m.at)}{m.editedAt ? ' · edited' : ''}</span></div>
                    {m.replyTo && <div className="tc-quote small">↪ {m.replyTo.user}: {m.replyTo.body ?? 'removed message'}</div>}
                    {m.removed ? <div className="muted small"><i>Message removed</i></div> : (
                      <>
                        {m.body && <div className="tc-body">{m.body}</div>}
                        {m.file && <ChatFile m={m} />}
                        {m.meetingUrl && <a className="btn sm tc-join" href={m.meetingUrl} target="_blank" rel="noreferrer"><Icon name="play" className="ic" /> Join video meeting</a>}
                      </>
                    )}
                    {!m.removed && !ch.isArchived && (
                      <div className="tc-actions">
                        <button className="link-btn small" onClick={() => { setReplyTo(m); setEditing(null); box.current?.focus(); }}>Reply</button>
                        {m.mine && m.kind === 'text' && Date.now() - new Date(m.at).getTime() < 24 * 3600_000 && <button className="link-btn small" onClick={() => { setEditing(m); setReplyTo(null); setText(m.body ?? ''); box.current?.focus(); }}>Edit</button>}
                        {(m.mine || me.permissions['org.user.manage']) && <button className="link-btn small" onClick={async () => {
                          if (!(await askConfirm('Remove this message from the chat? It is kept in the records.'))) return;
                          await api(`/api/v1/chat/messages/${m.id}/remove`, { method: 'POST', noWorkspace: true }).catch(() => undefined);
                          loadMsgs(ch.id);
                        }}>Remove</button>}
                      </div>
                    )}
                  </div>
                )];
              })}
              <div ref={listEnd} />
            </div>
            {err && <div className="error small" onClick={() => setErr('')}>{err}</div>}
            {ch.isArchived ? <div className="muted small" style={{ padding: 10 }}>This group is archived. You can read it but not write.</div> : (
              <div className="tc-compose">
                {(replyTo || editing) && (
                  <div className="tc-quote small">
                    {editing ? 'Editing your message' : `Replying to ${replyTo!.user}: ${(replyTo!.body ?? '').slice(0, 80)}`}
                    <button className="link-btn" style={{ marginLeft: 8 }} onClick={() => { setReplyTo(null); if (editing) setText(''); setEditing(null); }}>Cancel</button>
                  </div>
                )}
                {atMatches.length > 0 && (
                  <div className="tc-at card">{atMatches.map((p) => <button key={p.id} className="tc-at-item" onMouseDown={(e) => { e.preventDefault(); pickMention(p); }}>@{p.name}</button>)}</div>
                )}
                <div className="tc-compose-row">
                  {!editing && <button className="btn ghost sm" title="Share a file (up to 10 MB)" aria-label="Share a file" onClick={() => fileIn.current?.click()} disabled={busy}><Icon name="upload" /></button>}
                  <input ref={fileIn} type="file" hidden accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,audio/*,video/mp4" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f); }} />
                  <textarea ref={box} className="input" rows={1} value={text} placeholder={`Message ${title} (type @ to mention someone)`} aria-label="Message"
                    onChange={(e) => onType(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (atMatches.length) pickMention(atMatches[0]); else send(); }
                      if (e.key === 'Escape') { setAtQuery(null); setReplyTo(null); }
                    }} />
                  <button className="btn" onClick={send} disabled={busy || !text.trim()}>{editing ? 'Save' : 'Send'}</button>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {newDm && <PeoplePicker title="Message someone" people={people.filter((p) => p.id !== myId)} multi={false} onClose={() => setNewDm(false)} onPick={async ([id]) => {
        try {
          const c = await api<Channel>('/api/v1/chat/dm', { method: 'POST', body: { userId: id }, noWorkspace: true });
          setNewDm(false); await loadChannels(); setCurrent(c.id);
        } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
      }} />}
      {newGroup && <PeoplePicker title="New group" askName people={people.filter((p) => p.id !== myId)} multi onClose={() => setNewGroup(false)} onPick={async (ids, name) => {
        try {
          const c = await api<Channel>('/api/v1/chat/channels', { method: 'POST', body: { name, memberIds: ids }, noWorkspace: true });
          setNewGroup(false); await loadChannels(); setCurrent(c.id);
        } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
      }} />}
    </div>
  );
}

/** A shared file: pictures show in the chat, other files open on click. */
function ChatFile({ m }: { m: Msg }) {
  const [url, setUrl] = useState<string | null>(null);
  const isImg = m.file!.mime.startsWith('image/');
  useEffect(() => { if (isImg) fileUrl(m.id).then(setUrl).catch(() => setUrl(null)); }, [m.id, isImg]);
  if (isImg && url) return <a href={url} target="_blank" rel="noreferrer"><img loading="lazy" decoding="async" className="tc-img" src={url} alt={m.file!.name} /></a>;
  return (
    <button className="tc-file" onClick={async () => { try { const u = await fileUrl(m.id); const a = document.createElement('a'); a.href = u; a.download = m.file!.name; a.target = '_blank'; a.click(); } catch { /* gone */ } }}>
      <Icon name="download" className="ic" /> {m.file!.name} <span className="muted small">{size(m.file!.bytes)}</span>
    </button>
  );
}

function GroupMenu({ ch, people, myId, onDone }: { ch: Channel; people: Person[]; myId: string; onDone: (left: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const patch = async (body: object, left = false) => { await api(`/api/v1/chat/channels/${ch.id}`, { method: 'PATCH', body, noWorkspace: true }).catch(() => undefined); setOpen(false); onDone(left); };
  return (
    <div style={{ position: 'relative' }}>
      <button className="btn ghost sm" onClick={() => setOpen(!open)} aria-label="Group options" aria-expanded={open}>⋯</button>
      {open && (
        <div className="card tc-menu">
          {ch.isOwner && !ch.isArchived && <button className="link-btn" onClick={() => setAdding(true)}>Add people</button>}
          {ch.isOwner && !ch.isArchived && <button className="link-btn" onClick={async () => { const n = await askText('Group name', ch.name ?? ''); if (n) patch({ name: n }); }}>Rename</button>}
          {ch.isOwner && <button className="link-btn" onClick={() => patch({ archived: !ch.isArchived })}>{ch.isArchived ? 'Bring back' : 'Archive group'}</button>}
          <button className="link-btn" onClick={async () => { if (await askConfirm('Leave this group?')) patch({ removeMemberIds: [myId] }, true); }}>Leave group</button>
        </div>
      )}
      {adding && <PeoplePicker title="Add people" people={people.filter((p) => p.id !== myId)} multi onClose={() => setAdding(false)} onPick={(ids) => { setAdding(false); patch({ addMemberIds: ids }); }} />}
    </div>
  );
}

function PeoplePicker({ title, people, multi, askName, onPick, onClose }: { title: string; people: Person[]; multi: boolean; askName?: boolean; onPick: (ids: string[], name?: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [name, setName] = useState('');
  const list = people.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {askName && <div className="field"><label>Group name</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus /></div>}
        <input className="input" placeholder="Search people…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus={!askName} />
        <div className="tc-people">
          {list.map((p) => (
            <button key={p.id} className={`tc-item ${sel.includes(p.id) ? 'on' : ''}`} onClick={() => (multi ? setSel((s) => (s.includes(p.id) ? s.filter((x) => x !== p.id) : [...s, p.id])) : onPick([p.id]))}>
              {multi && <input type="checkbox" readOnly checked={sel.includes(p.id)} tabIndex={-1} />} {p.name}
            </button>
          ))}
          {!list.length && <p className="muted small">Nobody matches.</p>}
        </div>
        {multi && (
          <div className="row end" style={{ marginTop: 10 }}>
            <button className="btn ghost" onClick={onClose}>Cancel</button>
            <button className="btn" disabled={(askName && name.trim().length < 2) || (!askName && !sel.length)} onClick={() => onPick(sel, name.trim())}>{askName ? `Make group${sel.length ? ` with ${sel.length}` : ''}` : `Add ${sel.length}`}</button>
          </div>
        )}
      </div>
    </div>
  );
}
