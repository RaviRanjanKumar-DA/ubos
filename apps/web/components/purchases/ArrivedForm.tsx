'use client';

import { useState } from 'react';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

interface Row { id: string; description: string; qty: number; receivedQty: number }

/** How many of each line arrived. Starts with everything that is still to come. */
export function ArrivedForm({ items, locations, send, onDone }: { items: Row[]; locations: { id: string; name: string }[]; send: (body: { locationId: string | null; lines: { itemId: string; qty: number }[] }) => Promise<unknown>; onDone: () => void }) {
  const left = items.filter((i) => i.qty > i.receivedQty);
  const [n, setN] = useState<Record<string, string>>(Object.fromEntries(left.map((i) => [i.id, String(i.qty - i.receivedQty)])));
  const [loc, setLoc] = useState(locations[0]?.id ?? '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const lines = left.map((i) => ({ itemId: i.id, qty: Number(n[i.id]) || 0 })).filter((l) => l.qty > 0);
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { await send({ locationId: loc || null, lines }); onDone(); } catch (x) { setErr(errorText(x)); setBusy(false); } };
  return (
    <form className="mt-3 flex flex-col gap-3" onSubmit={save}>
      <Message kind="error">{err}</Message>
      {left.map((i) => <Field key={i.id} label={i.description} hint={t('{n} still to come', { n: i.qty - i.receivedQty })} className="max-w-md"><Input inputMode="numeric" value={n[i.id]} onChange={(e) => setN({ ...n, [i.id]: e.target.value.replace(/\D/g, '') })} /></Field>)}
      {locations.length > 0 && <Field label={t('Into stock at')} hint={t('Only products whose stock is counted.')} className="max-w-md"><Select value={loc} options={[...locations.map((l): [string, string] => [l.id, l.name]), ['', t('Not into stock')]]} onChange={(e) => setLoc(e.target.value)} /></Field>}
      <div><Button type="submit" disabled={busy || !lines.length}>{busy ? t('Saving…') : t('Save what arrived')}</Button></div>
    </form>
  );
}
