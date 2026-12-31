'use client';

import { useRef, useState } from 'react';
import { waFile } from '@ubos/shared';
import { Button, Message } from '@/components/ui';
import { firstName, KIND, size, type Msg, type QuickReply, type Thread } from '@/lib/chats';
import { t } from '@/lib/i18n';

/** What is written goes to the customer, or stays with the team as a private note. */
export function Composer({ th, quick, answers, onClear, busy, onText, onFile, onNote }: { th: Thread; quick: QuickReply[]; answers: Msg | null; onClear: () => void; busy: boolean; onText: (text: string) => Promise<boolean>; onFile: (f: File, caption: string) => Promise<boolean>; onNote: (text: string) => Promise<boolean> }) {
  const canWrite = th.windowOpen && !th.optedOut, [mode, setMode] = useState<'message' | 'note'>(canWrite ? 'message' : 'note'), [text, setText] = useState(''), [file, setFile] = useState<File | null>(null), [err, setErr] = useState(''), input = useRef<HTMLInputElement>(null);
  const note = mode === 'note' || !canWrite, files = th.channel === 'whatsapp';
  const choose = (f: File | undefined) => { setErr(''); if (!f) return; const k = waFile(f.name); if (!k) return setErr(t('WhatsApp takes photos (JPG, PNG), videos (MP4), sound files, PDF, Word, Excel, PowerPoint and text files')); if (f.size > k.maxMb * 1024 * 1024) return setErr(t('This file can have at most {n} MB', { n: k.maxMb })); setFile(f); setMode('message'); };
  const send = async () => { const ok = note ? await onNote(text.trim()) : file ? await onFile(file, text.trim()) : await onText(text.trim()); if (ok) { setText(''); setFile(null); onClear(); } };
  return (
    <div className="flex flex-col gap-2">
      <Message kind="error">{err}</Message>
      {!note && quick.length > 0 && <div className="chips quick-replies">{quick.map((q) => <button type="button" key={q.id} className="chip" title={q.body} onClick={() => setText(q.body.replace(/\{name\}/g, firstName(th.name) || 'there'))}>{q.title}</button>)}</div>}
      {!note && answers && <div className="flex items-center justify-between gap-2 rounded-md bg-secondary px-3 py-1.5 text-xs"><span className="line-clamp-1">{t('Answer to')}: {answers.body ?? t(KIND[answers.type] ?? 'Message')}</span><Button size="sm" variant="ghost" aria-label={t('Do not answer this message')} onClick={onClear}>×</Button></div>}
      {!note && file && <div className="flex items-center justify-between gap-2 rounded-md bg-secondary px-3 py-1.5 text-xs"><span className="break-all">{file.name} ({size(file.size)})</span><Button size="sm" variant="ghost" aria-label={t('Remove the file')} onClick={() => setFile(null)}>×</Button></div>}
      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <textarea className={`input ${note ? 'bg-warn-bg' : ''}`} rows={2} value={text} maxLength={note ? 2000 : th.channel === 'instagram' ? 1000 : file ? 1024 : 4096} aria-label={note ? t('Private note') : t('Reply')} placeholder={note ? t('A note for your team. The customer never sees it.') : t('Type a reply…')}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!busy && (text.trim() || (file && !note))) void send(); } }} />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={busy || (!text.trim() && !(file && !note))}>{note ? t('Save the note') : t('Send')}</Button>
          {canWrite && files && <><input ref={input} type="file" className="hidden" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ''; }} /><Button variant="outline" disabled={busy} onClick={() => input.current?.click()}>{t('Add a file')}</Button></>}
          {canWrite && <Button variant="ghost" onClick={() => setMode(note ? 'message' : 'note')}>{note ? t('Write to the customer') : t('Private note')}</Button>}
        </div>
      </form>
    </div>
  );
}
