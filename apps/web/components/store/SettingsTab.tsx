'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { STORE, type StoreHome } from '@/lib/store';

const Check = ({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint?: React.ReactNode }) => <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={on} onChange={(e) => set(e.target.checked)} /><span><b className="font-medium">{label}</b>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span></label>;
const two = 'grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2', rs = (p: number | null | undefined) => (p == null ? '' : String(p / 100)), paise = (s: string) => (s.trim() ? Math.round(Number(s) * 100) : null);

/** Everything the store does by rule. New stores start closed. */
export function SettingsTab({ home, reload }: { home: StoreHome; reload: () => void }) {
  const s = home.store, [f, setF] = useState({
    name: s?.name ?? home.suggest.name, slug: s?.slug ?? home.suggest.slug, intro: s?.intro ?? '', color: s?.color ?? '#1d4ed8', language: s?.language ?? ('en' as 'en' | 'hi'), pricesWithGst: s?.pricesWithGst ?? false, locationId: s?.locationId ?? '',
    takesOnline: s?.takesOnline ?? home.online, takesCod: s?.takesCod ?? true, codFee: rs(s?.codFeePaise ?? 0), codMax: rs(s ? s.codMaxPaise : 500000), ships: s?.ships ?? true, ship: rs(s?.shipPaise ?? 0), freeFrom: rs(s?.freeFromPaise), minOrder: rs(s?.minOrderPaise ?? 0), areas: s?.areas ?? '', sendDays: String(s?.sendDays ?? 2),
    pickup: s?.pickup ?? false, pickupText: s?.pickupText ?? '', returnDays: String(s?.returnDays ?? 7), returnText: s?.returnText ?? '', careName: s?.careName ?? '', careMobile: s?.careMobile ?? home.suggest.careMobile ?? '', careEmail: s?.careEmail ?? home.suggest.careEmail ?? '', whatsapp: s?.whatsapp ?? '',
  });
  const [err, setErr] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), set = (x: Partial<typeof f>) => setF({ ...f, ...x });
  const save = async (isOpen: boolean) => {
    setBusy(true); setErr(''); setNote('');
    const { codFee, codMax, ship, freeFrom, minOrder, ...rest } = f;
    try {
      await api(STORE, { method: 'PUT', body: { ...rest, isOpen, locationId: f.locationId || null, codFeePaise: paise(codFee) ?? 0, codMaxPaise: paise(codMax), shipPaise: paise(ship) ?? 0, freeFromPaise: paise(freeFrom), minOrderPaise: paise(minOrder) ?? 0, sendDays: Number(f.sendDays) || 0, returnDays: Number(f.returnDays) || 0 } });
      setNote(isOpen ? t('Saved. The store is open.') : t('Saved. The store is closed.')); reload();
    } catch (x) { setErr(errorText(x)); }
    setBusy(false);
  };
  const line = (k: keyof typeof f, label: string, hint?: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => <Field label={label} hint={hint}><Input value={String(f[k])} onChange={(e) => set({ [k]: e.target.value })} {...more} /></Field>;
  const num = (k: keyof typeof f, label: string, hint?: string) => <Field label={label} hint={hint}><Input inputMode="numeric" value={String(f[k])} onChange={(e) => set({ [k]: e.target.value.replace(/\D/g, '').slice(0, 7) })} /></Field>;
  const long = (k: 'intro' | 'returnText' | 'areas', label: string, max: number, hint?: string, placeholder?: string) => <Field label={label} hint={hint}><textarea className="input" rows={3} maxLength={max} value={f[k]} placeholder={placeholder} onChange={(e) => set({ [k]: e.target.value })} /></Field>;
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); void save(!!s?.isOpen); }}>
      <fieldset disabled={!home.canManage} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
        <Card title={t('The store')}>
          <div className="flex flex-col gap-4">
            <div className={two}>
              {line('name', t('Name of the store'), undefined, { required: true, minLength: 2, maxLength: 80 })}
              {line('slug', t('Its address'), t('Small letters, digits and -. With your own domain the store opens at your-domain/shop.'), { required: true, pattern: '[a-z0-9][a-z0-9\\-]{1,38}[a-z0-9]', autoCapitalize: 'off' })}
              <Field label={t('Language of the store')}><Select value={f.language} onChange={(e) => set({ language: e.target.value as 'en' | 'hi' })} options={[['en', 'English'], ['hi', 'हिन्दी']]} /></Field>
              <Field label={t('Colour')}><Input type="color" value={f.color} onChange={(e) => set({ color: e.target.value })} /></Field>
            </div>
            {long('intro', t('A few words about the store'), 500)}
            <div className={two}>
              {line('whatsapp', t('WhatsApp number for questions'), t('Shown as a button in the store.'), { type: 'tel', maxLength: 20 })}
              <Field label={t('Stock is taken from')}><Select value={f.locationId} onChange={(e) => set({ locationId: e.target.value })} options={[['', t('The main stock location')], ...home.locations.map((l): [string, string] => [l.id, l.name])]} /></Field>
            </div>
            {home.registered && <Check on={f.pricesWithGst} set={(pricesWithGst) => set({ pricesWithGst })} label={t('My product prices already contain GST')} hint={t('Off: GST is added to the price of the product list, and the store shows the price with GST.')} />}
          </div>
        </Card>
        <Card title={t('Payment')}>
          <div className="flex flex-col gap-4">
            <Check on={f.takesOnline} set={(takesOnline) => set({ takesOnline })} label={t('Online: UPI, card, net banking')} hint={home.online ? t('Through your own Razorpay account. The money goes straight to you.') : <>{t('Razorpay is not connected yet.')} <Link href="/app/integrations">{t('Connect it')}</Link></>} />
            <Check on={f.takesCod} set={(takesCod) => set({ takesCod })} label={t('Cash on delivery')} hint={t('A customer can have at most 3 such orders open at a time.')} />
            {f.takesCod && <div className={two}>{num('codFee', t('Extra fee (₹)'))}{num('codMax', t('Up to an order of (₹)'), t('Empty: no limit'))}</div>}
          </div>
        </Card>
        <Card title={t('Delivery')}>
          <div className="flex flex-col gap-4">
            <Check on={f.ships} set={(ships) => set({ ships })} label={t('We send the goods')} />
            {f.ships && <><div className={two}>{num('ship', t('Delivery costs (₹)'), t('0: free'))}{num('freeFrom', t('Free from an order of (₹)'), t('Empty: never'))}{num('sendDays', t('Goods leave the shop within (days)'))}</div>{long('areas', t('Only to these PIN codes'), 5000, t('Whole PIN codes or their first digits, with commas. Empty: all of India.'), '110, 1220, 201301')}</>}
            <Check on={f.pickup} set={(pickup) => set({ pickup })} label={t('Customers may collect from the shop')} />
            {f.pickup && line('pickupText', t('Where and when'), undefined, { maxLength: 300, placeholder: t('e.g. 12 MG Road, 10 AM to 8 PM') })}
            <div className={two}>{num('minOrder', t('Smallest order (₹)'), t('0: any amount'))}</div>
          </div>
        </Card>
        <Card title={t('Returns and complaints')}>
          <div className="flex flex-col gap-4">
            <div className={two}>{num('returnDays', t('Customers can ask for a return within (days)'), t('0: they have to contact you. Damaged or wrong goods must always be taken back.'))}</div>
            {long('returnText', t('More about your returns'), 2000)}
            <p className="m-0 text-sm text-muted-foreground">{t('The law (E-Commerce Rules, 2020) wants the name and contact of the person who looks after complaints on every online store.')}</p>
            <div className={two}>{line('careName', t('Name'), undefined, { maxLength: 120 })}{line('careMobile', t('Mobile number'), undefined, { type: 'tel', maxLength: 20 })}{line('careEmail', t('Email'), undefined, { type: 'email', maxLength: 160 })}</div>
          </div>
        </Card>
        <Message kind="notice">{note}</Message><Message kind="error">{err}</Message>
        {home.canManage && <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy}>{t('Save')}</Button>{s?.isOpen ? <Button variant="outline" disabled={busy} onClick={() => save(false)}>{t('Save and close the store')}</Button> : <Button variant="outline" disabled={busy} onClick={() => save(true)}>{t('Save and open the store')}</Button>}</div>}
      </fieldset>
    </form>
  );
}
