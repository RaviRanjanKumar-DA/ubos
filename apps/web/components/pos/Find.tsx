'use client';

import { useEffect, useRef, useState } from 'react';
import { findProducts, shelfPrice } from '@ubos/shared';
import { Button } from '@/components/ui';
import { POS, rs, type Item, type StartData } from '@/lib/pos';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { CameraScan, canScan } from './CameraScan';

/** Scan, type or press: how a product gets into the cart. A scanner types very fast and presses Enter, so the box always listens. */
export function Find({ data, workspaceId, online, onAdd, onOther }: { data: StartData; workspaceId: string; online: boolean; onAdd: (p: Item, serial?: string) => void; onOther: () => void }) {
  const [q, setQ] = useState(''), [cam, setCam] = useState(false), [note, setNote] = useState(''), box = useRef<HTMLInputElement>(null);
  const { exact, rows } = findProducts(data.products, q), o = { withGst: data.counter.pricesWithGst, registered: !!data.seller?.gstin };
  useEffect(() => {
    // Typing anywhere, when no other box is open, goes into the search box.
    const key = (e: KeyboardEvent) => { const el = document.activeElement; if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && (!el || el === document.body || el.tagName === 'BUTTON') && !document.querySelector('[role=dialog]')) box.current?.focus(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const take = async (text: string) => {
    const f = findProducts(data.products, text), p = f.exact ?? (f.rows.length === 1 ? f.rows[0] : null);
    setNote('');
    if (p) { onAdd(p); setQ(''); return; }
    if (f.rows.length) return;
    if (online) try {
      const l = await api<{ packageId: string | null; serial: string | null }>(`${POS}/lot?code=${encodeURIComponent(text.trim())}`, { workspace: workspaceId }), hit = data.products.find((x) => x.id === l.packageId);
      if (hit) { onAdd(hit, l.serial ?? undefined); setQ(''); return; }
    } catch { /* the note below says enough */ }
    setNote(t('Nothing found for “{q}”', { q: text })); setQ('');
  };
  return (
    <section aria-label={t('Products')} className="flex min-h-0 min-w-0 flex-col gap-3">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (q.trim()) take(q); }}>
        <input ref={box} autoFocus className="input h-11 min-w-0 flex-1 text-base" value={q} onChange={(e) => { setQ(e.target.value); setNote(''); }} placeholder={t('Scan a barcode or type a name')} aria-label={t('Scan a barcode or type a name')} autoComplete="off" autoCapitalize="off" spellCheck={false} />
        {canScan() && <Button variant="outline" className="h-11" onClick={() => setCam(!cam)}>{cam ? t('Stop camera') : t('Camera')}</Button>}
        <Button variant="outline" className="h-11" onClick={onOther}>{t('Other item')}</Button>
      </form>
      {cam && <CameraScan onFound={take} />}
      {note && <p role="status" className="m-0 rounded-md bg-warn-bg px-3 py-2 text-sm text-warn">{note}</p>}
      <div className="grid min-h-0 grid-cols-[repeat(auto-fill,minmax(140px,1fr))] content-start gap-2 overflow-y-auto pb-2 max-lg:max-h-[38dvh] lg:flex-1">
        {rows.map((p) => (
          <button key={p.id} type="button" onClick={() => { onAdd(p); setQ(''); }} className={`flex min-h-20 min-w-0 cursor-pointer flex-col justify-between rounded-lg border bg-card p-3 text-left ${exact?.id === p.id ? "border-brand" : "border-border"} text-foreground [font-family:inherit] hover:border-brand focus-visible:outline-2`}>
            <span className="line-clamp-2 text-sm font-medium break-words">{p.name}</span>
            <span className="mt-1 flex items-baseline justify-between gap-2"><b>{rs(shelfPrice(p, o))}</b>{p.left !== null && <span className={`text-xs ${p.left > 0 ? 'text-muted-foreground' : 'text-bad'}`}>{t('{n} left', { n: p.left })}</span>}</span>
          </button>
        ))}
        {!rows.length && <p className="muted col-span-full text-sm">{data.products.length ? t('Nothing fits. Try another word.') : t('No products yet. Add them under Products & prices.')}</p>}
      </div>
    </section>
  );
}
