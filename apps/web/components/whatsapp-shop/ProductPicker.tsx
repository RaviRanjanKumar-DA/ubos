'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button, Input, Message } from '@/components/ui';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { WA_SHOP, type ShopProduct } from '@/lib/whatsapp-shop';

const MOST = 30;

/** Chooses products of the gallery to send into a chat. */
export function ProductPicker({ catalogue, busy, onSend, onClose }: { catalogue: boolean; busy: boolean; onSend: (ids: string[], text: string) => void; onClose: () => void }) {
  const list = useApi<ShopProduct[]>(`${WA_SHOP}/products`);
  const [ids, setIds] = useState<string[]>([]), [q, setQ] = useState(''), [text, setText] = useState('');
  const has = q.trim().toLowerCase(), rows = (list.data ?? []).filter((p) => !has || `${p.name} ${p.category ?? ''}`.toLowerCase().includes(has));
  const flip = (id: string) => setIds((v) => (v.includes(id) ? v.filter((x) => x !== id) : [...v, id]));
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3">
      <Message kind="error">{list.error?.message}</Message>
      {list.data && !list.data.length && <p className="m-0 text-sm">{t('No products in your gallery yet.')} <Link href="/app/gallery">{t('Open the gallery')}</Link></p>}
      {!!list.data?.length && <Input aria-label={t('Search products')} placeholder={t('Search products')} value={q} onChange={(e) => setQ(e.target.value)} />}
      <div className="flex max-h-52 flex-col gap-1 overflow-y-auto">
        {rows.map((p) => {
          const off = catalogue && !p.ready;
          return (
            <label key={p.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={ids.includes(p.id)} disabled={off || (!ids.includes(p.id) && ids.length >= MOST)} onChange={() => flip(p.id)} />
              <span className="min-w-0 flex-1 truncate">{p.name}{off && <span className="text-muted-foreground"> · {t('needs a JPG or PNG photo')}</span>}</span>
              <span className="tabular-nums">{inr(p.pricePaise, 2)}</span>
            </label>
          );
        })}
      </div>
      {!!ids.length && <Input aria-label={t('Your message (optional)')} placeholder={t('Your message (optional)')} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
        <Button size="sm" disabled={busy || !ids.length} onClick={() => onSend(ids, text.trim())}>{t('Send {n} products', { n: ids.length })}</Button>
      </div>
    </div>
  );
}
