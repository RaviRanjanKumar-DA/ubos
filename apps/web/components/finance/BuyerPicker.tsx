'use client';

import { useEffect, useState } from 'react';
import { Button, Field, Input, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';

export interface KnownBuyer { id: string; name: string; code: string; mobile: string | null; gstin: string | null; billingAddress: string | null; stateCode: string | null }
export interface TypedBuyer { name: string; mobile: string; email: string }

/** Who a bill is for: search a known customer, or type a new one. Left empty it is a walk-in sale. */
export function BuyerPicker({ known, typed, onKnown, onTyped }: { known: KnownBuyer | null; typed: TypedBuyer; onKnown: (c: KnownBuyer | null) => void; onTyped: (b: TypedBuyer) => void }) {
  const [hits, setHits] = useState<KnownBuyer[]>([]);
  const q = typed.mobile.trim() || typed.name.trim();
  useEffect(() => {
    if (known || q.length < 2) { setHits([]); return; }
    const id = setTimeout(() => api<KnownBuyer[]>(`/api/v1/direct-bills/customers?${new URLSearchParams({ q })}`).then(setHits).catch(() => setHits([])), 250);
    return () => clearTimeout(id);
  }, [q, known]);
  if (known) {
    return (
      <div className="flex items-start justify-between gap-2 text-sm">
        <div><b>{known.name}</b><div className="text-muted-foreground">{[known.code, known.mobile, known.gstin].filter(Boolean).join(' · ')}</div></div>
        <Button type="button" size="sm" variant="ghost" onClick={() => onKnown(null)}>{t('Change')}</Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Mobile (optional)')}><Input type="tel" inputMode="tel" maxLength={20} value={typed.mobile} onChange={(e) => onTyped({ ...typed, mobile: e.target.value })} /></Field>
        <Field label={t('Name (optional)')}><Input maxLength={120} value={typed.name} onChange={(e) => onTyped({ ...typed, name: e.target.value })} /></Field>
      </div>
      {hits.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={t('Known customers')}>
          {hits.map((c) => <li key={c.id}><Button type="button" size="sm" variant="outline" className="h-auto w-full justify-start py-1.5 text-left whitespace-normal" onClick={() => onKnown(c)}>{[c.name, c.code, c.mobile].filter(Boolean).join(' · ')}</Button></li>)}
        </ul>
      )}
      {(typed.name || typed.mobile) ? <Field label={t('Email (optional)')}><Input type="email" maxLength={160} value={typed.email} onChange={(e) => onTyped({ ...typed, email: e.target.value })} /></Field>
        : <Message>{t('Leave it empty for a walk-in sale. With a mobile number the bill stays in the customer’s history.')}</Message>}
    </div>
  );
}
