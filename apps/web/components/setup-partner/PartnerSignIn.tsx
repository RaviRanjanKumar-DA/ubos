'use client';

import { useState } from 'react';
import { HumanCheck, useHumanCheck } from '@/components/HumanCheck';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { setupApi, setupToken } from '@/lib/setup-partner';

/** Sign-in with a code sent to the email UBOS has for the partner. */
export function PartnerSignIn({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<{ challenge: string; minutes: number } | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const human = useHumanCheck();
  const run = async (job: () => Promise<void>) => { setBusy(true); setErr(''); try { await job(); } catch (e) { human.reset(); setErr(e instanceof Error ? e.message : 'Failed'); } setBusy(false); };
  const ask = (e: React.FormEvent) => { e.preventDefault(); run(async () => { setSent(await setupApi('/login', { email, ...human.fields() })); setCode(''); }); };
  const enter = (e: React.FormEvent) => { e.preventDefault(); run(async () => { setupToken.set((await setupApi<{ token: string }>('/verify', { challenge: sent!.challenge, code })).token); onDone(); }); };
  return (
    <Card className="mx-auto max-w-md" title="Partner sign in">
      <Message kind="error">{err}</Message>
      {!sent ? (
        <form onSubmit={ask} className="flex flex-col gap-3">
          <Field label="Email address" hint="The one UBOS has for you. We send a code, so there is no password."><Input type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <HumanCheck check={human} />
          <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</Button>
        </form>
      ) : (
        <form onSubmit={enter} className="flex flex-col gap-3">
          <p className="m-0 text-sm">If <b className="break-words">{email}</b> belongs to a partner, a 6-digit code is on its way. It works for {sent.minutes} minutes.</p>
          <Field label="Code"><Input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
          <Button type="submit" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Sign in'}</Button>
          <Button variant="ghost" onClick={() => { setSent(null); setErr(''); }}>Use another email or get a new code</Button>
        </form>
      )}
    </Card>
  );
}
