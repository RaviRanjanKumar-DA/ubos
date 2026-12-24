'use client';

import { useState } from 'react';
import { inr } from '@/lib/money';
import { Badge, Button, Field, Input, Message } from '@/components/ui';

export type Sharing = { on: false } | { on: true; linkDays: number; visits: number; payTo: string | null; links: { type: string; title: string; url: string; pricePaise: number | null; startsAt: string | null }[] };
const TYPE: Record<string, string> = { event: 'Event', page: 'Page', form: 'Enquiry form', gallery: 'Products', checkout: 'Checkout page' };
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });

/** A partner's or affiliate's own links, ready to copy or send on WhatsApp, and where they want to be paid (8.5). */
export function ShareLinks({ sharing, onPayTo }: { sharing: Extract<Sharing, { on: true }>; onPayTo: (payTo: string) => Promise<unknown> }) {
  const [payTo, setPayTo] = useState(sharing.payTo ?? '');
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const copy = (url: string) => navigator.clipboard.writeText(url).then(() => setMsg({ kind: 'notice', text: 'Link copied.' })).catch(() => setMsg({ kind: 'error', text: 'Could not copy. Press and hold the link to copy it.' }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await onPayTo(payTo.trim()); setMsg({ kind: 'notice', text: 'Saved.' }); } catch (x) { setMsg({ kind: 'error', text: x instanceof Error ? x.message : 'Could not save' }); }
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-sm text-muted-foreground">Whoever opens your link and buys or enquires within {sharing.linkDays} days counts for you. {sharing.visits} visits through your links in the last 30 days.</p>
      <Message kind={msg?.kind}>{msg?.text}</Message>
      {!sharing.links.length && <p className="m-0">There is nothing to share just now. Please look again later.</p>}
      <ul className="m-0 list-none divide-y divide-border p-0">
        {sharing.links.map((l) => (
          <li key={l.url} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0 flex-1 basis-60"><b>{l.title}</b> <Badge tone="grey">{TYPE[l.type] ?? l.type}</Badge>
              <div className="text-xs break-all text-muted-foreground">{l.startsAt && `${day(l.startsAt)} · `}{l.pricePaise ? `${inr(l.pricePaise)} · ` : ''}{l.url}</div></div>
            <div className="flex gap-1"><Button size="sm" onClick={() => copy(l.url)}>Copy link</Button><a className="btn sm outline" href={`https://wa.me/?text=${encodeURIComponent(`${l.title}\n${l.url}`)}`} target="_blank" rel="noreferrer">WhatsApp</a></div>
          </li>
        ))}
      </ul>
      <form className="flex flex-wrap items-end gap-2" onSubmit={save}>
        <Field label="Where should we pay you?" hint="UPI ID, or bank account and IFSC. Only the team that pays you sees it."><Input className="min-w-64" maxLength={300} value={payTo} onChange={(e) => setPayTo(e.target.value)} placeholder="name@upi" /></Field>
        <Button type="submit" variant="outline">Save</Button>
      </form>
    </div>
  );
}
