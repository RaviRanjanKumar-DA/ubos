'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { bytesText } from '@ubos/shared';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { API_URL } from '@/lib/api';
import { setLanguage, t } from '@/lib/i18n';
import { istWhen } from '@/lib/ist';

interface View { organization: string; name: string; bytes: number; expiresAt: string; password: boolean }

/** The page somebody outside opens to get one file. */
export default function SharedFilePage() {
  const { org, token } = useParams<{ org: string; token: string }>(), url = `${API_URL}/public/files/${encodeURIComponent(org)}/${encodeURIComponent(token)}`;
  const [v, setV] = useState<View | null>(null), [gone, setGone] = useState(''), [err, setErr] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [started, setStarted] = useState(false);
  useEffect(() => {
    if (navigator.language.toLowerCase().startsWith('hi')) setLanguage('hi');
    fetch(url).then(async (r) => { const b = await r.json().catch(() => ({})); if (r.ok) setV(b); else setGone(t(b.message ?? 'This page could not be loaded')); }).catch(() => setGone(t('This page could not be loaded')));
  }, [url]);
  const get = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) }), b = await r.json().catch(() => ({}));
      // The browser saves it straight to the disk; the page stays open.
      if (r.ok) { window.location.href = `${url}/content?ticket=${encodeURIComponent(b.ticket)}`; setStarted(true); } else setErr(t(b.message ?? 'Could not send. Please try again.'));
    } catch { setErr(t('Could not send. Please try again.')); }
    setBusy(false);
  };
  if (gone) return <main className="mx-auto max-w-xl px-4 py-10"><Card title={t('File')}><p className="m-0">{gone}</p></Card></main>;
  if (!v) return null;
  return (
    <main className="mx-auto max-w-xl px-4 py-10">
      <Card title={t('{name} has shared a file with you', { name: v.organization })}>
        <form className="flex flex-col gap-4" onSubmit={(e) => void get(e)}>
          <p className="m-0"><b className="break-words">{v.name}</b><br /><span className="text-sm text-muted-foreground">{bytesText(v.bytes)} · {t('Works until {date}', { date: istWhen(v.expiresAt) })}</span></p>
          <Message kind="error">{err}</Message>
          {started && !err && <Message>{t('The download has started.')}</Message>}
          {v.password && <Field label={t('Password')} hint={t('Ask the person who sent you this link.')}><Input type="password" required maxLength={72} autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
          <div><Button type="submit" disabled={busy}>{t('Download')}</Button></div>
          <p className="m-0 text-xs text-muted-foreground">{t('Open files only from people you know.')}</p>
        </form>
      </Card>
    </main>
  );
}
