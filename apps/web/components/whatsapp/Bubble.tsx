'use client';

import { useState } from 'react';
import { EMOJI, KIND, type Msg } from '@/lib/chats';
import { t } from '@/lib/i18n';
import { ChatFile } from './ChatFile';

const TICK: Record<string, string> = { queued: '…', sent: '✓', delivered: '✓✓', read: '✓✓', failed: '⚠' };
export const time = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** One message, with its file, what it answers, reactions, and the small Reply and emoji buttons. */
export function Bubble({ chatId, m, last, workspace, onAnswer, onReact }: { chatId: string; m: Msg; last: boolean; workspace?: string | null; onAnswer?: () => void; onReact?: (emoji: string) => void }) {
  const [pick, setPick] = useState(false), small = 'cursor-pointer rounded border-0 bg-transparent px-1.5 py-0.5 text-xs text-muted-foreground hover:text-brand';
  const words = m.file && m.body === m.file.name ? null : m.body;
  return (
    <div className={`bubble ${m.direction === 'in' ? 'in' : 'out'} ${m.status === 'failed' ? 'failed' : ''}`}>
      {m.templateName && <div className="small muted">{t('Template')}: {m.templateName}</div>}
      {m.quoted && <div className="mb-1 line-clamp-2 border-0 border-l-2 border-solid border-brand pl-2 text-xs text-muted-foreground">{m.quoted.ours ? `${t('You')}: ` : ''}{m.quoted.text ?? t(KIND[m.quoted.type] ?? 'Message')}</div>}
      {m.file && <ChatFile chatId={chatId} m={m} auto={last} workspace={workspace} />}
      {(words || !m.file) && <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{words ?? `[${t(KIND[m.type] ?? m.type)}]`}</div>}
      {!!m.options?.length && <div className="small muted">{t('Buttons')}: {m.options.join(' · ')}</div>}
      <div className="bubble-meta">
        {(m.reaction || m.ourReaction) && <span className="mr-1 text-sm">{m.reaction}{m.ourReaction}</span>}
        {m.direction === 'out' && !m.by && !m.templateName ? `${t('Bot')} · ` : ''}{m.by ? `${m.by} · ` : ''}{time(m.at)} {m.direction === 'out' && <span className={m.status === 'read' ? 'tick-read' : ''} title={m.status}>{TICK[m.status] ?? ''}</span>}
      </div>
      {m.error && <div className="text-xs text-bad">{t(m.error)}</div>}
      {onAnswer && <div className="flex flex-wrap items-center gap-1"><button type="button" className={small} onClick={onAnswer}>↩ {t('Answer this')}</button><button type="button" className={small} aria-expanded={pick} aria-label={t('Add an emoji')} onClick={() => setPick(!pick)}>☺</button>
        {pick && EMOJI.map((e) => <button key={e} type="button" className={`${small} text-base`} aria-label={e} onClick={() => { setPick(false); onReact?.(m.ourReaction === e ? '' : e); }}>{e}</button>)}</div>}
    </div>
  );
}
