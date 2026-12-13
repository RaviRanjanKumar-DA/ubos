'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';

function useOpenDraft() {
  const router = useRouter();
  const [err, setErr] = useState('');
  const open = async (make: () => Promise<{ id: string }>) => {
    setErr('');
    try { router.push(`/app/invoices/${(await make()).id}`); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
  };
  return { err, open };
}
const Err = ({ text }: { text: string }) => (text ? <div className="small" style={{ color: 'var(--bad)', whiteSpace: 'normal' }}>{text}</div> : null);

/** Turns a quote into a draft invoice. */
export function InvoiceFromQuote({ quoteId }: { quoteId: string }) {
  const { err, open } = useOpenDraft();
  return <><button className="btn sm ghost" onClick={() => open(() => api<{ id: string }>(`/api/v1/invoices/from-quote/${quoteId}`, { method: 'POST' }))}>Invoice</button><Err text={err} /></>;
}

/** A draft invoice on a lead that has no quote. */
export function NewInvoice({ leadId, workspace }: { leadId: string; workspace: string }) {
  const { err, open } = useOpenDraft();
  return <><button className="btn sm outline" onClick={() => open(() => api<{ id: string }>('/api/v1/invoices', { method: 'POST', workspace, body: { leadId, items: [{ description: 'Item', qty: 1, unitPaise: 0, gstBp: 1800 }] } }))}>New invoice</button><Err text={err} /></>;
}

/** Turns a quote into a draft sales order (6.11). */
export function OrderFromQuote({ quoteId, workspace }: { quoteId: string; workspace: string }) {
  const router = useRouter();
  const [err, setErr] = useState('');
  const make = async () => {
    setErr('');
    try { router.push(`/app/orders/${(await api<{ id: string }>(`/api/v1/orders/from-quote/${quoteId}`, { method: 'POST', body: {}, workspace })).id}`); }
    catch (e) { if (e instanceof ApiError && e.code === 'ALREADY_ORDERED' && (e.details as { id?: string } | undefined)?.id) router.push(`/app/orders/${(e.details as { id: string }).id}`); else setErr(e instanceof ApiError ? e.message : 'Failed'); }
  };
  return <><button className="btn sm ghost" onClick={make}>Order</button><Err text={err} /></>;
}

/** Starts a project for a (won) lead (6.12). */
export function ProjectFromLead({ leadId, name, workspace }: { leadId: string; name: string; workspace: string }) {
  const router = useRouter();
  const [err, setErr] = useState('');
  const make = async () => {
    setErr('');
    try { router.push(`/app/projects/${(await api<{ id: string }>('/api/v1/projects', { method: 'POST', body: { leadId, name: name.slice(0, 120) }, workspace })).id}`); }
    catch (e) { setErr(e instanceof ApiError ? e.message : 'Failed'); }
  };
  return <><button className="btn sm outline" onClick={make}>Start project</button><Err text={err} /></>;
}
