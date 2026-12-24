'use client';

import { useState } from 'react';
import type { PostIdea } from '@ubos/shared';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { social } from '@/lib/social';

/** Three posts to choose from, written by the AI from one line. */
export function Ideas({ onPick }: { onPick: (text: string) => void }) {
  const [about, setAbout] = useState(''), [language, setLanguage] = useState('hinglish');
  const [ideas, setIdeas] = useState<PostIdea[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const ask = async () => { setBusy(true); setError(''); try { setIdeas((await social<{ ideas: PostIdea[] }>('/ideas', 'POST', { about, language })).ideas); } catch (x) { setError(errorText(x)); } setBusy(false); };
  return (
    <details className="rounded-md border border-border p-3">
      <summary className="cursor-pointer font-medium">{t('Get ideas from AI')}</summary>
      <div className="mt-3 flex flex-col gap-3">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <Field label={t('What is the post about?')}><Input value={about} maxLength={500} placeholder={t('For example: new evening batch from Monday')} onChange={(e) => setAbout(e.target.value)} /></Field>
          <Field label={t('Language')}><Select value={language} onChange={(e) => setLanguage(e.target.value)} options={[['hinglish', 'Hinglish'], ['hindi', 'हिन्दी'], ['english', 'English']]} /></Field>
        </div>
        <div><Button variant="outline" disabled={busy || about.trim().length < 3} onClick={() => void ask()}>{busy ? t('Writing…') : t('Write 3 ideas')}</Button></div>
        <Message kind="error">{error}</Message>
        {ideas.map((i) => (
          <div key={i.text} className="flex flex-col gap-2 rounded-md bg-muted p-3 text-sm">
            <div className="whitespace-pre-wrap break-words">{i.text}</div>
            {i.photo && <div className="text-muted-foreground">{t('Photo that fits')}: {i.photo}</div>}
            <div><Button size="sm" onClick={() => onPick(i.text)}>{t('Use this')}</Button></div>
          </div>
        ))}
        {!!ideas.length && <p className="m-0 text-sm text-muted-foreground">{t('Read it once before you use it: AI can be wrong.')}</p>}
      </div>
    </details>
  );
}
