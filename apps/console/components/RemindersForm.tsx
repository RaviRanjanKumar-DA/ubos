'use client';

import { useState } from 'react';
import { platformApi } from '@ubos/ui/api';
import { Message } from '@ubos/ui/kit';
import { errText, type Msg, type Settings } from '../lib/settings';

/** Settings → Reminders: the owner's daily email about licences that are ending. */
export function RemindersForm({ s, onSaved }: { s: Settings; onSaved: (s: Settings) => void }) {
  const [f, setF] = useState({ ownerDigestEnabled: s.ownerDigestEnabled, ownerDigestDays: s.ownerDigestDays });
  const [msg, setMsg] = useState<Msg>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(null);
    try { onSaved(await platformApi<Settings>('/platform/v1/settings/reminders', { method: 'PUT', body: f })); setMsg({ kind: 'notice', text: 'Saved.' }); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  const test = async () => {
    setMsg(null);
    try { const r = await platformApi<{ items: number }>('/platform/v1/reminders/digest', { method: 'POST' }); setMsg({ kind: 'notice', text: `Sent to your email (${r.items} ${r.items === 1 ? 'licence' : 'licences'} on the list).` }); }
    catch (x) { setMsg({ kind: 'error', text: errText(x) }); }
  };
  return (
    <form className="card" onSubmit={save}>
      <h2>Licence expiry reminders</h2>
      <p className="small muted" style={{ marginTop: -6 }}>Every morning (after 9 AM) console owners, admins and finance users get one email listing licences that end soon, those in grace days and those paused. Customers&apos; admins get their own reminders 7, 3 and 1 day before the end.</p>
      <label className="row small" style={{ gap: 8, marginBottom: 12 }}><input type="checkbox" checked={f.ownerDigestEnabled} onChange={(e) => setF({ ...f, ownerDigestEnabled: e.target.checked })} />Send me the daily reminder email</label>
      <div className="field" style={{ maxWidth: 260 }}><label htmlFor="rm-d">List licences ending within (days)</label><input id="rm-d" className="input" type="number" min={1} max={90} required value={f.ownerDigestDays} onChange={(e) => setF({ ...f, ownerDigestDays: Number(e.target.value) })} /></div>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      <div className="row"><button className="btn">Save</button><button type="button" className="btn ghost" onClick={test}>Email me today&apos;s list now</button></div>
    </form>
  );
}
