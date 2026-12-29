'use client';

import { useState, type FormEvent } from 'react';
import { POS_PAPERS, type PosPaper } from '@ubos/shared';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import { errorText } from '@/lib/download';
import { POS, send, type CounterRow } from '@/lib/pos';
import { t } from '@/lib/i18n';

const Check = ({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint: string }) => <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={on} onChange={(e) => set(e.target.checked)} /><span><b className="font-medium">{label}</b><br /><span className="text-xs text-muted-foreground">{hint}</span></span></label>;

/** A new counter or the settings of one. */
export function CounterForm({ c, locations, onClose, onSaved }: { c: CounterRow | null; locations: { id: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: c?.name ?? '', locationId: c ? c.locationId ?? '' : locations[0]?.id ?? '', paper: c?.paper ?? '80' as PosPaper, upiVpa: c?.upiVpa ?? '', footer: c?.footer ?? '', maxDiscountPct: String(c?.maxDiscountPct ?? 10), pricesWithGst: c?.pricesWithGst ?? false, allowCredit: c?.allowCredit ?? false, sellShort: c?.sellShort ?? false });
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), set = (x: Partial<typeof f>) => setF({ ...f, ...x });
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await send(c ? `${POS}/counters/${c.id}` : `${POS}/counters`, { ...f, locationId: f.locationId || null, upiVpa: f.upiVpa.trim() || null, footer: f.footer.trim() || null, maxDiscountPct: Number(f.maxDiscountPct) || 0 }, c ? 'PATCH' : 'POST'); onSaved(); }
    catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  return (
    <Popup title={c ? c.name : t('New counter')} onClose={onClose} wide>
      <form className="flex flex-col gap-4" onSubmit={save}>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <Field label={t('Name')}><Input autoFocus required minLength={2} maxLength={60} value={f.name} placeholder={t('e.g. Front desk')} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label={t('Stock is taken from')}><Select value={f.locationId} onChange={(e) => set({ locationId: e.target.value })} options={[['', t('Do not touch the stock')], ...locations.map((l): [string, string] => [l.id, l.name])]} /></Field>
          <Field label={t('Printer paper')}><Select value={f.paper} onChange={(e) => set({ paper: e.target.value as PosPaper })} options={Object.entries(POS_PAPERS).map(([k, l]) => [k, t(l)])} /></Field>
          <Field label={t('Most discount a cashier may give (%)')}><Input inputMode="numeric" value={f.maxDiscountPct} onChange={(e) => set({ maxDiscountPct: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></Field>
          <Field label={t('UPI ID for the QR code')} hint={t('The customer scans it with any UPI app.')}><Input value={f.upiVpa} placeholder="shop@bank" autoCapitalize="off" onChange={(e) => set({ upiVpa: e.target.value })} /></Field>
          <Field label={t('Last line of the bill')}><Input maxLength={300} value={f.footer} placeholder={t('e.g. Goods can be changed within 7 days')} onChange={(e) => set({ footer: e.target.value })} /></Field>
        </div>
        <Check on={f.pricesWithGst} set={(pricesWithGst) => set({ pricesWithGst })} label={t('My product prices already contain GST')} hint={t('Off: GST is added to the price of the product list, and the counter shows the price with GST.')} />
        <Check on={f.allowCredit} set={(allowCredit) => set({ allowCredit })} label={t('Known customers may pay later')} hint={t('Only with a mobile number. What is open is then in Collections.')} />
        <Check on={f.sellShort} set={(sellShort) => set({ sellShort })} label={t('Sell even when the stock says there is none')} hint={t('Such sales are listed for you to look at.')} />
        <Message kind="error">{err}</Message>
        <Button type="submit" className="self-start" disabled={busy}>{t('Save')}</Button>
      </form>
    </Popup>
  );
}
