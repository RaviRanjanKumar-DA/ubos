'use client';

import { useState } from 'react';
import Link from 'next/link';
import { bestRates, chargedGrams, sortRates } from '@ubos/shared';
import { Badge, Button, Card, Field, Input, Message, Select } from '@/components/ui';
import { courierSend, SHIPMENTS, type BookStart, type Rates } from '@/lib/courier';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';

const digits = (v: string, n: number) => v.replace(/\D/g, '').slice(0, n);

/** Books a courier for one dispatch: where to, how big, which courier. */
export function BookForm({ dispatchId, onDone }: { dispatchId: string; onDone: (text?: string) => void }) {
  const start = useApi<BookStart>(`${SHIPMENTS}/start/${dispatchId}`, { deps: [dispatchId] });
  if (!start.data) return start.error ? <Message kind="error">{start.error.message}</Message> : null;
  if (!start.data.connected || start.data.problem || start.data.foreign) return (
    <Card title={t('Book courier')}>
      <p className="mt-0">{start.data.foreign ? t('Only orders in rupees can be booked, for delivery inside India.') : start.data.problem ?? t('Connect your own Shiprocket account first. One account gives you the prices of many courier companies.')}</p>
      <div className="flex gap-2">{!start.data.foreign && <Link className="btn" href="/app/integrations">{t('Open Integrations')}</Link>}<Button variant="ghost" onClick={() => onDone()}>{t('Go back')}</Button></div>
    </Card>
  );
  return <Form dispatchId={dispatchId} s={start.data} onDone={onDone} />;
}

function Form({ dispatchId, s, onDone }: { dispatchId: string; s: BookStart; onDone: (text?: string) => void }) {
  const [to, setTo] = useState({ ...s.to, email: s.to.email ?? '' });
  const [size, setSize] = useState({ kg: s.box ? String(s.box.weightG / 1000) : '', l: String(s.box?.lengthCm ?? ''), b: String(s.box?.breadthCm ?? ''), h: String(s.box?.heightCm ?? '') });
  const [pickup, setPickup] = useState(s.pickups.some((p) => p.name === s.pickup) ? s.pickup! : s.pickups[0]?.name ?? '');
  const [cod, setCod] = useState(s.cod);
  const [tell, setTell] = useState(!!s.to.email);
  const [rates, setRates] = useState<Rates | null>(null);
  const [courier, setCourier] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const box = { weightG: Math.round(Number(size.kg) * 1000) || 0, lengthCm: Number(size.l) || 0, breadthCm: Number(size.b) || 0, heightCm: Number(size.h) || 0 };
  const boxed = Object.values(box).every((n) => n > 0), charged = boxed ? chargedGrams(box) : 0, best = bestRates(rates ?? []);
  const from = s.pickups.find((p) => p.name === pickup);
  // Prices belong to one box and one PIN code: they go as soon as either changes.
  const stale = <T,>(set: (v: T) => void) => (v: T) => { set(v); setRates(null); setCourier(0); };
  const run = async (job: () => Promise<void>) => { setBusy(true); setErr(''); try { await job(); } catch (x) { setErr(errorText(x)); } finally { setBusy(false); } };
  const text = (k: 'name' | 'address' | 'city', label: string, max: number, className = '') => <Field label={label} className={className}><Input required maxLength={max} value={to[k]} onChange={(e) => setTo({ ...to, [k]: e.target.value })} /></Field>;
  const cm = (k: 'l' | 'b' | 'h', label: string) => <Field label={label}><Input required inputMode="numeric" value={size[k]} onChange={(e) => stale(setSize)({ ...size, [k]: digits(e.target.value, 3) })} /></Field>;
  const prices = () => run(async () => { const r = sortRates(await courierSend<Rates>('/prices', { dispatchId, fromPincode: from!.pincode, pincode: to.pincode, box, cod })); setRates(r); setCourier(r[0]?.id ?? 0); });
  const book = () => run(async () => {
    const r = await courierSend<{ awb: string; courier: string; problem: string | null }>('', { dispatchId, pickup, courierId: courier, ratePaise: rates?.find((x) => x.id === courier)?.ratePaise ?? null, cod, tell, box, to: { ...to, email: to.email.trim() || null } });
    onDone(`${t('Booked with {name}: {awb}', { name: r.courier, awb: r.awb })}${r.problem ? ` ${t('The pickup was not taken:')} ${r.problem}` : ''}`);
  });
  if (!s.pickups.length) return <Card title={t('Book courier')}><p className="mt-0">{t('Your Shiprocket account has no pickup address yet. Add one there under Settings, then open this again.')}</p><Button variant="ghost" onClick={() => onDone()}>{t('Go back')}</Button></Card>;
  return (
    <Card title={`${t('Book courier')}: ${s.number}`}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void (rates ? book() : prices()); }}>
        <Message kind="error">{err}</Message>
        <div className="grid gap-3 sm:grid-cols-3">
          {text('name', t('Who gets it'), 80)}
          <Field label={t('Mobile')}><Input required inputMode="tel" maxLength={20} value={to.phone} onChange={(e) => setTo({ ...to, phone: e.target.value })} /></Field>
          <Field label={t('Email')}><Input type="email" required={tell} maxLength={200} value={to.email} onChange={(e) => setTo({ ...to, email: e.target.value })} /></Field>
          {text('address', t('House, street, area'), 180, 'sm:col-span-3')}
          {text('city', t('City'), 50)}
          <Field label={t('State')}><Select required value={to.state} onChange={(e) => setTo({ ...to, state: e.target.value })} options={[['', t('Choose…')], ...s.states.map((x) => [x, x] as [string, string])]} /></Field>
          <Field label={t('PIN code')}><Input required inputMode="numeric" pattern="[1-9][0-9]{5}" value={to.pincode} onChange={(e) => stale(setTo)({ ...to, pincode: digits(e.target.value, 6) })} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Field label={t('Goes from')} className="col-span-2 sm:col-span-1"><Select value={pickup} onChange={(e) => stale(setPickup)(e.target.value)} options={s.pickups.map((p) => [p.name, `${p.name}, ${p.city}`])} /></Field>
          <Field label={t('Weight (kg)')}><Input required inputMode="decimal" value={size.kg} onChange={(e) => stale(setSize)({ ...size, kg: e.target.value.replace(/[^\d.]/g, '').slice(0, 7) })} /></Field>
          {cm('l', t('Length (cm)'))}{cm('b', t('Width (cm)'))}{cm('h', t('Height (cm)'))}
        </div>
        {charged > box.weightG && <p className="m-0 text-sm text-muted-foreground">{t('The box is big for its weight, so couriers charge for {kg} kg.', { kg: Math.round(charged / 10) / 100 })}</p>}
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2"><input type="checkbox" checked={cod} onChange={(e) => stale(setCod)(e.target.checked)} />{t('Cash on delivery: the courier collects {amount}', { amount: inr(s.valuePaise, 2) })}</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} />{t('Email the tracking link to the customer')}</label>
        </div>
        {rates && (rates.length === 0 ? <Message kind="error">{t('No courier takes this parcel to that PIN code.')}</Message> : (
          <div role="radiogroup" aria-label={t('Courier')} className="flex flex-col gap-2">
            {rates.map((r) => (
              <label key={r.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border p-3 ${courier === r.id ? 'border-primary' : 'border-border'}`}>
                <input type="radio" name="courier" checked={courier === r.id} onChange={() => setCourier(r.id)} />
                <b className="min-w-0 flex-1">{r.name}</b>
                {r.id === best.cheapest && <Badge tone="ok">{t('Cheapest')}</Badge>}{r.id === best.fastest && <Badge tone="brand">{t('Fastest')}</Badge>}
                <span className="text-sm text-muted-foreground">{r.days ? t('{n} days', { n: r.days }) : r.by ?? ''}</span>
                <b>{inr(r.ratePaise, 2)}</b>
              </label>
            ))}
            <p className="m-0 text-xs text-muted-foreground">{t('The charge is taken from your Shiprocket wallet.')}</p>
          </div>
        ))}
        <div className="flex gap-2">
          {rates?.length ? <Button type="submit" disabled={busy || !courier}>{busy ? t('Booking…') : t('Book')}</Button> : <Button type="submit" disabled={busy || !boxed || to.pincode.length !== 6}>{busy ? t('Asking…') : t('See prices')}</Button>}
          <Button variant="ghost" onClick={() => onDone()}>{t('Go back')}</Button>
        </div>
      </form>
    </Card>
  );
}
