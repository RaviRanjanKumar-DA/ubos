'use client';

import { useEffect, useState } from 'react';
import { ADD_USER_MODE } from '@ubos/shared';
import { ApiError, platformApi } from '@ubos/ui/api';
import { Button, Message } from '@ubos/ui/kit';

interface Rules { addUsersMode: string; showPricesWithGst: boolean }

/** How licences are sold: ways to add users to a running licence, and prices with or without GST on the website. */
export function SellingRules() {
  const [f, setF] = useState<Rules | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { platformApi<Rules>('/platform/v1/selling').then(setF).catch((e) => setMsg({ kind: 'error', text: e.message })); }, []);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { setF(await platformApi<Rules>('/platform/v1/selling', { method: 'PUT', body: f })); setMsg({ kind: 'notice', text: 'Saved. The website shows it within 5 minutes, Billing at once.' }); }
    catch (x) { setMsg({ kind: 'error', text: x instanceof ApiError ? x.message : 'Failed' }); } finally { setBusy(false); }
  };
  return (
    <form className="card mb-4 p-4" onSubmit={save}>
      <h2 className="mt-0">Selling rules</h2>
      {msg && <Message kind={msg.kind}>{msg.text}</Message>}
      {f && (
        <div className="grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]">
          <div className="field m-0">
            <label htmlFor="sr-add">When a customer adds users to a running licence</label>
            <select id="sr-add" className="input" value={f.addUsersMode} onChange={(e) => setF({ ...f, addUsersMode: e.target.value })}>
              <option value="both">Customer chooses (both ways)</option>
              <option value="till_end">Only: {ADD_USER_MODE.till_end.label.toLowerCase()}</option>
              <option value="extend">Only: {ADD_USER_MODE.extend.label.toLowerCase()}</option>
            </select>
          </div>
          <div className="field m-0">
            <label htmlFor="sr-gst">Website prices are first shown</label>
            <select id="sr-gst" className="input" value={f.showPricesWithGst ? 'with' : 'without'} onChange={(e) => setF({ ...f, showPricesWithGst: e.target.value === 'with' })}>
              <option value="without">Without GST</option>
              <option value="with">With GST</option>
            </select>
          </div>
          <Button type="submit" disabled={busy}>Save</Button>
        </div>
      )}
    </form>
  );
}
