'use client';

import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Button, Card, Field, Input, Message } from '@/components/ui';
import type { DialerSettings } from '@/lib/dialer';

/** Org-wide link to the calling provider that rings customers for predictive campaigns. Hidden for people who cannot manage integrations. */
export function DialerSettingsCard() {
  const [s, setS] = useState<DialerSettings | null>(null);
  const [form, setForm] = useState({ url: '', key: '', fromNumber: '', isEnabled: false });
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<DialerSettings>('/api/v1/dialer/settings').then((r) => { setS(r); setForm({ url: r.url ?? '', key: '', fromNumber: r.fromNumber ?? '', isEnabled: r.isEnabled }); }).catch(() => setS(null));
  }, []);
  if (!s) return null;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const r = await api<DialerSettings>('/api/v1/dialer/settings', { method: 'PUT', body: { url: form.url || null, key: form.key || undefined, fromNumber: form.fromNumber || null, isEnabled: form.isEnabled } });
      setS(r); setForm({ ...form, key: '' }); setMsg({ kind: 'notice', text: 'Dialer settings saved.' });
    } catch (x) { setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : 'Could not save' }); }
    setBusy(false);
  };
  return (
    <Card title="Predictive dialer provider">
      <form onSubmit={save} className="grid gap-3 md:grid-cols-2">
        <p className="small muted m-0 md:col-span-2">Your calling provider rings customers for predictive campaigns and sends each answer back to UBOS, signed with the key below.</p>
        <Field label="Provider call URL (https)"><Input type="url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://dialer.example.com/calls" maxLength={500} /></Field>
        <Field label="Shared key" hint={s.hasKey ? 'A key is saved. Leave blank to keep it.' : 'At least 16 characters.'}><Input type="password" autoComplete="new-password" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} minLength={16} maxLength={300} /></Field>
        <Field label="Caller ID shown to customers"><Input value={form.fromNumber} onChange={(e) => setForm({ ...form, fromNumber: e.target.value })} maxLength={20} placeholder="+91…" /></Field>
        <label className="flex items-center gap-2 self-end"><input type="checkbox" checked={form.isEnabled} onChange={(e) => setForm({ ...form, isEnabled: e.target.checked })} /> Predictive dialing is on</label>
        <div className="md:col-span-2"><Message kind={msg?.kind}>{msg?.text}</Message><Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button></div>
      </form>
    </Card>
  );
}
