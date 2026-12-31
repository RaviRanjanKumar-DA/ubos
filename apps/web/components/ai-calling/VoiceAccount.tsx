'use client';

import { useState } from 'react';
import { askConfirm } from '@/components/Dialogs';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import type { AiCallingData } from '@/lib/ai-calling';

/** The organization's own account with the voice provider: the key is checked, encrypted and never shown again. */
export function VoiceAccount({ account, onDone }: { account: AiCallingData['account']; onDone: (t: string) => void }) {
  const [key, setKey] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, text: string) => { setBusy(true); setErr(''); try { await fn(); setKey(''); onDone(text); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); } };
  return (
    <Card title="Voice account">
      <p className="small muted m-0">The voice, the phone line and the talking run on your own account at <a href="https://www.bolna.ai" target="_blank" rel="noreferrer">Bolna</a>, an Indian voice AI company. You pay them for the minutes. Create an account there, rent or connect a phone number, and copy the API key here.</p>
      <Message kind="error">{err}</Message>
      {account.connected && <p className="m-0">Connected with the key ending in <b>{account.keyHint}</b>.</p>}
      {account.canConnect ? (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api('/api/v1/ai-calling/account', { method: 'PUT', body: { key: key.trim() } }), 'Voice account connected.'); }}>
          <Field label={account.connected ? 'New API key' : 'API key'} className="min-w-64 flex-1"><Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} required minLength={16} /></Field>
          <Button type="submit" disabled={busy || key.trim().length < 16}>{busy ? 'Checking…' : account.connected ? 'Change key' : 'Connect'}</Button>
          {account.connected && <Button variant="ghost" disabled={busy} onClick={async () => { if (await askConfirm('Disconnect the voice account? AI campaigns are paused and the AI callers stop. Also take the number off the agent in your Bolna account.')) await run(() => api('/api/v1/ai-calling/account', { method: 'DELETE' }), 'Voice account disconnected.'); }}>Disconnect</Button>}
        </form>
      ) : !account.connected && <p className="m-0">Ask an organization admin to connect it.</p>}
    </Card>
  );
}
