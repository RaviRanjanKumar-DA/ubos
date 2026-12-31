'use client';

import { useState } from 'react';
import { SITE_TEXT_LIMITS, type Feature } from '@ubos/shared';
import { Button, Field, Input, Message } from '@ubos/ui/kit';
import { Textarea } from '@ubos/ui/components/textarea';
import { useSaveTexts } from '../lib/website';

/** The title and text of one feature in the owner's own words; empty brings the original back. */
export function FeatureWords({ f, own, onDone }: { f: Feature; own?: { title: string; text: string }; onDone: () => void }) {
  const [title, setTitle] = useState(own?.title || f.title);
  const [text, setText] = useState(own?.text || f.text);
  const { save, msg, busy } = useSaveTexts();
  const send = async (t: string, x: string) => { if (await save({ feature: { id: f.id, title: t.trim() === f.title ? '' : t, text: x.trim() === f.text ? '' : x } })) onDone(); };
  return (
    <form className="max-w-xl" onSubmit={(e) => { e.preventDefault(); void send(title, text); }}>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <Field label="Title"><Input maxLength={SITE_TEXT_LIMITS.title} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Text" className="mt-3"><Textarea rows={4} maxLength={SITE_TEXT_LIMITS.text} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>Save</Button>
        {own && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => send('', '')}>Use the original text</Button>}
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
