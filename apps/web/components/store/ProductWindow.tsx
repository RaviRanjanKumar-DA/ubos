'use client';

import { useState, type FormEvent } from 'react';
import { STORE_LIMITS } from '@ubos/shared';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input, Message } from '@/components/ui';
import { api, apiUpload } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { shrink } from '@/lib/shrink-photo';
import { STORE, type StoreHome, type StoreItem } from '@/lib/store';
import { TeamPhoto } from './TeamPhoto';

/** Photos, text and sizes of one product, as the store shows them. */
export function ProductWindow({ p, home, onClose, onChanged }: { p: StoreItem; home: StoreHome; onClose: () => void; onChanged: () => void }) {
  const [f, setF] = useState({ inStore: p.inStore, description: p.description ?? '', variantGroup: p.variantGroup ?? '', variantName: p.variantName ?? '', madeIn: p.madeIn ?? '' }), [err, setErr] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), path = `${STORE}/products/${p.id}`;
  const act = async (fn: () => Promise<unknown>, done = '') => { setBusy(true); setErr(''); setNote(''); try { await fn(); setNote(done); onChanged(); } catch (e) { setErr(errorText(e)); } setBusy(false); };
  const add = (files: FileList | null) => files?.length && act(async () => { for (const one of [...files].slice(0, STORE_LIMITS.photos)) await apiUpload(`${path}/photos`, await shrink(one, 1400)); });
  const set = (x: Partial<typeof f>) => setF({ ...f, ...x });
  return (
    <Popup title={p.name} onClose={onClose} wide>
      <form className="flex flex-col gap-4" onSubmit={(e: FormEvent) => { e.preventDefault(); void act(() => api(path, { method: 'PATCH', body: f }), t('Saved.')); }}>
        <div>
          <b className="text-sm">{t('Photos')}</b> <span className="text-xs text-muted-foreground">{t('Up to {n}. The first one is shown in the list.', { n: STORE_LIMITS.photos })}</span>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {p.photos.map((x, i) => (
              <span key={x} className="flex flex-col items-center gap-1">
                <TeamPhoto product={p.id} photo={x} alt={`${p.name}, ${i + 1}`} />
                {home.canProducts && <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => api(`${path}/photos/${x.split('?')[0]}`, { method: 'DELETE' }))}>{t('Remove')}</Button>}
              </span>
            ))}
            {home.canProducts && p.photos.length < STORE_LIMITS.photos && <label className="btn outline sm">{t('Add photos')}<input hidden multiple type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => { void add(e.target.files); e.target.value = ''; }} /></label>}
          </div>
        </div>
        <fieldset disabled={!home.canProducts} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.inStore} onChange={(e) => set({ inStore: e.target.checked })} />{t('Show in the store')}</label>
          <Field label={t('Description')}><textarea className="input" rows={5} maxLength={5000} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
            <Field label={t('Belongs to')} hint={t('Give all sizes or colours of one thing the same name here, e.g. Cotton shirt. They become one product with a choice.')}><Input maxLength={120} value={f.variantGroup} onChange={(e) => set({ variantGroup: e.target.value })} /></Field>
            <Field label={t('Size or colour')}><Input maxLength={60} value={f.variantName} placeholder={t('e.g. Blue, L')} onChange={(e) => set({ variantName: e.target.value })} /></Field>
            <Field label={t('Country it was made in')} hint={t('Goods from abroad must show it (E-Commerce Rules, 2020).')}><Input maxLength={60} value={f.madeIn} placeholder={t('e.g. India')} onChange={(e) => set({ madeIn: e.target.value })} /></Field>
          </div>
          <Message kind="notice">{note}</Message><Message kind="error">{err}</Message>
          {home.canProducts && <Button type="submit" className="self-start" disabled={busy}>{t('Save')}</Button>}
        </fieldset>
      </form>
    </Popup>
  );
}
