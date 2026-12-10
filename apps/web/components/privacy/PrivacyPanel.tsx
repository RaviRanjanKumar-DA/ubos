'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useShell } from '@/components/AppShell';
import { askConfirm, askText } from '@/components/Dialogs';

export const CHANNEL_LABEL: Record<string, string> = { processing: 'Use of data', marketing: 'Offers & updates', whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', call: 'Calls' };
const SOURCE_LABEL: Record<string, string> = { web_form: 'Web form', manual: 'Staff', whatsapp_reply: 'WhatsApp reply', unsubscribe_link: 'Unsubscribe link', import: 'Import', api: 'API', portal: 'Portal' };
const fmt = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

interface ConsentView {
  current: Record<string, { granted: boolean; at: string; source: string } | undefined>;
  optOut: { whatsapp: boolean; sms: boolean; email: boolean }; erasedAt: string | null;
  history: { id: string; channel: string; granted: boolean; source: string; noticeVersion: number | null; ip: string | null; note: string | null; createdAt: string; by: string | null }[];
}

/** Customer 360: consent per channel with its history, "download their data" and erase (DPDP Act). */
export function PrivacyPanel({ customerId, code, orgWide, onErased }: { customerId: string; code: string; orgWide: boolean; onErased: () => void }) {
  const { can } = useShell();
  const [v, setV] = useState<ConsentView | null>(null);
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [showAll, setShowAll] = useState(false);
  const [erasing, setErasing] = useState(false);
  const opts = { noWorkspace: orgWide };
  const load = useCallback(() => { api<ConsentView>(`/api/v1/privacy/customers/${customerId}/consents`, opts).then(setV).catch(() => setV(null)); }, [customerId, orgWide]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  if (!v) return null;

  const status = (ch: string) => {
    const c = v.current[ch];
    if (ch in v.optOut && v.optOut[ch as 'sms'] && (!c || c.granted)) return { label: 'Opted out', cls: 'bad' };
    if (!c) return { label: 'Not recorded', cls: 'grey' };
    return c.granted ? { label: 'Agreed', cls: 'ok' } : { label: 'Withdrawn', cls: 'bad' };
  };
  async function toggle(ch: string, granted: boolean) {
    const note = await askText(`${granted ? 'Record consent' : 'Withdraw consent'} for ${CHANNEL_LABEL[ch]}: how did the customer tell you? (optional)`);
    if (note === null) return;
    try {
      await api(`/api/v1/privacy/customers/${customerId}/consents`, { method: 'POST', body: { channel: ch, granted, ...(note ? { note } : {}) }, ...opts });
      setMsg({ ok: `${CHANNEL_LABEL[ch]}: ${granted ? 'consent recorded' : 'consent withdrawn'}.` }); load();
    } catch (e) { setMsg({ err: e instanceof Error ? e.message : 'Failed' }); }
  }
  async function download() {
    try {
      const data = await api<unknown>(`/api/v1/privacy/customers/${customerId}/export`, opts);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = `customer-data-${code}.json`; a.click(); URL.revokeObjectURL(a.href);
      setMsg({ ok: 'Data file downloaded. Share it only with the customer, after checking who is asking.' });
    } catch (e) { setMsg({ err: e instanceof Error ? e.message : 'Failed' }); }
  }
  const editable = can('crm.customer.update') && !v.erasedAt;
  const hist = showAll ? v.history : v.history.slice(0, 5);

  return (
    <div className="card" style={{ marginTop: 14 }}>
      <div className="camp-top">
        <h2>Privacy & consent</h2>
        <div className="row">
          {can('privacy.manage') && <button className="btn sm outline" onClick={download}>Download their data</button>}
          {can('privacy.manage') && !v.erasedAt && <button className="btn sm danger" onClick={() => setErasing(true)}>Erase personal data</button>}
        </div>
      </div>
      {v.erasedAt && <div className="notice">Personal data erased on {fmt(v.erasedAt)}. Invoices, payments and the consent history are kept as the law requires.</div>}
      {msg.ok && <div className="notice">{msg.ok}</div>}
      {msg.err && <div className="error">{msg.err}</div>}
      <div className="consent-grid">
        {Object.keys(CHANNEL_LABEL).map((ch) => {
          const s = status(ch);
          return (
            <div key={ch} className="consent-chip" data-channel={ch}>
              <div><div className="small"><b>{CHANNEL_LABEL[ch]}</b></div><span className={`badge ${s.cls}`}>{s.label}</span></div>
              {editable && <button className="btn sm ghost" onClick={() => toggle(ch, s.cls !== 'ok')}>{s.cls === 'ok' ? 'Withdraw' : 'Record'}</button>}
            </div>
          );
        })}
      </div>
      <h3 style={{ margin: '14px 0 6px', fontSize: 14 }}>History</h3>
      {!v.history.length ? <p className="small muted">No consent recorded yet. Web forms record it when the person ticks the box.</p> : (
        <div className="table-wrap"><table className="table" data-cards>
          <thead><tr><th>When</th><th>What</th><th>How</th><th>Details</th></tr></thead>
          <tbody>{hist.map((h) => (
            <tr key={h.id}>
              <td data-label="When" className="small">{fmt(h.createdAt)}</td>
              <td data-label="What"><span className={`badge ${h.granted ? 'ok' : 'bad'}`}>{h.granted ? 'Agreed' : 'Withdrew'}</span> {CHANNEL_LABEL[h.channel] ?? h.channel}</td>
              <td data-label="How" className="small">{SOURCE_LABEL[h.source] ?? h.source}{h.by ? ` · ${h.by}` : ''}</td>
              <td data-label="Details" className="small muted">{[h.noticeVersion ? `notice v${h.noticeVersion}` : '', h.ip ? `IP ${h.ip}` : '', h.note ?? ''].filter(Boolean).join(' · ') || '—'}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {v.history.length > 5 && <button className="btn sm ghost" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show fewer' : `Show all ${v.history.length}`}</button>}
      {erasing && <EraseDialog customerId={customerId} code={code} orgWide={orgWide} onClose={() => setErasing(false)} onDone={(t) => { setErasing(false); setMsg({ ok: t }); load(); onErased(); }} />}
    </div>
  );
}

function EraseDialog({ customerId, code, orgWide, onClose, onDone }: { customerId: string; code: string; orgWide: boolean; onClose: () => void; onDone: (t: string) => void }) {
  const [typed, setTyped] = useState('');
  const [requests, setRequests] = useState<{ id: string; requesterName: string; createdAt: string }[]>([]);
  const [requestId, setRequestId] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ id: string; kind: string; customerId: string | null; requesterName: string; createdAt: string }[]>('/api/v1/privacy/requests?status=open', { noWorkspace: true })
      .then((r) => setRequests(r.filter((x) => x.kind === 'erase' && (!x.customerId || x.customerId === customerId)))).catch(() => undefined);
  }, [customerId]);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (!await askConfirm('This removes the name, numbers, emails, messages, remarks and recordings for good. It cannot be undone. Continue?', 'Erase')) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ leads: number; conversations: number; tickets: number; recordings: number }>(`/api/v1/privacy/customers/${customerId}/erase`, { method: 'POST', body: { confirmCode: typed, ...(requestId ? { requestId } : {}) }, noWorkspace: orgWide });
      onDone(`Erased: ${r.leads} enquiries, ${r.conversations} chats, ${r.tickets} tickets, ${r.recordings} recordings cleaned.`);
    } catch (e2) { setErr(e2 instanceof ApiError ? e2.message : 'Failed'); setBusy(false); }
  }
  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()} onSubmit={go}>
        <h2>Erase personal data</h2>
        <p className="small">Removes the customer&apos;s name, numbers, emails, address, PAN, custom fields, remarks, message text, call numbers and recordings, ticket text and booking details.</p>
        <p className="small muted">Kept: invoices and payments (tax law), the consent history (proof), and counts in reports. The record shows as &ldquo;Erased customer {code}&rdquo;.</p>
        {requests.length > 0 && (
          <div className="field"><label>Linked erase request</label>
            <select className="input" value={requestId} onChange={(e) => setRequestId(e.target.value)}>
              <option value="">None</option>{requests.map((r) => <option key={r.id} value={r.id}>{r.requesterName} · {fmt(r.createdAt)}</option>)}
            </select>
          </div>
        )}
        <div className="field"><label>Type the customer code <b>{code}</b> to confirm</label><input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></div>
        {err && <div className="error">{err}</div>}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn danger" disabled={busy || typed.trim().toUpperCase() !== code.toUpperCase()}>{busy ? 'Erasing…' : 'Erase for good'}</button>
        </div>
      </form>
    </div>
  );
}
