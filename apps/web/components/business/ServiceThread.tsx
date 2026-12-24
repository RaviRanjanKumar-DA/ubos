'use client';

import { useState, type ReactNode } from 'react';
import { Button, Input } from '@/components/ui';
import { language, t } from '@/lib/i18n';
import type { ThreadMessage, ThreadPaper } from '@/lib/services';

const when = (d: string) => new Date(d).toLocaleString(language() === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Papers and messages of one order, the same for the customer and the partner. */
export function ServiceThread({ me, messages, papers, paperActions, onOpen, onSay }: {
  me: 'customer' | 'partner'; messages: ThreadMessage[]; papers: ThreadPaper[]; paperActions?: (p: ThreadPaper) => ReactNode; onOpen: (p: ThreadPaper) => void; onSay?: (body: string) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  return (
    <div className="flex flex-col gap-3">
      <b className="text-sm">{t('Papers')}</b>
      {!papers.length && <p className="m-0 text-sm text-muted-foreground">{t('No papers yet.')}</p>}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {papers.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-0 break-words">{p.title}</span>
            <span className="text-xs text-muted-foreground">{p.by === me ? t('from you') : p.by === 'partner' ? t('from the partner') : t('from the customer')}</span>
            <Button size="sm" variant="outline" onClick={() => onOpen(p)}>{t('Download')}</Button>
            {paperActions?.(p)}
          </li>
        ))}
      </ul>
      <b className="text-sm">{t('Messages')}</b>
      {!messages.length && <p className="m-0 text-sm text-muted-foreground">{t('No messages yet.')}</p>}
      <ul className="m-0 flex max-h-80 list-none flex-col gap-2 overflow-y-auto p-0">
        {messages.map((m) => (
          <li key={m.id} className={`max-w-[85%] rounded-md px-3 py-2 text-sm ${m.by === me ? 'self-end bg-brand-50' : 'self-start bg-secondary'}`}>
            <p className="m-0 whitespace-pre-line break-words">{m.body}</p>
            <span className="text-xs text-muted-foreground">{m.author} · {when(m.createdAt)}</span>
          </li>
        ))}
      </ul>
      {onSay && (
        <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (await onSay(text.trim())) setText(''); }}>
          <Input aria-label={t('Message')} placeholder={t('Write a message')} maxLength={2000} required value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" disabled={!text.trim()}>{t('Send')}</Button>
        </form>
      )}
    </div>
  );
}
