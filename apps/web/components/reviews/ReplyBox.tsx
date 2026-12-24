'use client';

import { useState } from 'react';
import { replyTooLong } from '@ubos/shared';
import { Button, Field, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { reviewsApi } from '@/lib/reviews';

/** Writes a reply, with a first draft from the AI. `send` puts it on Google; without it the text is copied. */
export function ReplyBox({ stars, text, start = '', aiOn, send, onClose }: { stars: number; text: string; start?: string; aiOn: boolean; send?: (reply: string) => Promise<void>; onClose?: () => void }) {
  const [reply, setReply] = useState(start), [language, setLanguage] = useState('same'), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const run = async (job: () => Promise<void>) => { setBusy(true); setMsg(null); try { await job(); } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); } setBusy(false); };
  const draft = () => run(async () => setReply((await reviewsApi<{ reply: string }>('/draft', 'POST', { stars, text, language })).reply));
  const copy = () => run(async () => { await navigator.clipboard.writeText(reply); setMsg({ kind: 'notice', text: t('Text copied.') }); });
  return (
    <div className="flex flex-col gap-2">
      {aiOn && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('Language')}><Select value={language} onChange={(e) => setLanguage(e.target.value)} options={[['same', t('As in the review')], ['hinglish', 'Hinglish'], ['hindi', 'हिन्दी'], ['english', 'English']]} /></Field>
          <Button variant="outline" disabled={busy} onClick={() => void draft()}>{busy ? t('Writing…') : t('Write with AI')}</Button>
        </div>
      )}
      <Field label={t('Your reply')} hint={t('Everybody can read it. Do not write phone numbers, bills or other private details of the customer.')}><textarea className="input" rows={4} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} /></Field>
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {replyTooLong(reply) && <Message kind="error">{t('The reply is too long for Google')}</Message>}
      <div className="flex flex-wrap gap-2">
        {send ? <Button disabled={busy || reply.trim().length < 2 || replyTooLong(reply)} onClick={() => void run(() => send(reply.trim()))}>{t('Reply on Google')}</Button> : <Button disabled={busy || !reply.trim()} onClick={() => void copy()}>{t('Copy the text')}</Button>}
        {onClose && <Button variant="ghost" onClick={onClose}>{t('Close')}</Button>}
      </div>
    </div>
  );
}
