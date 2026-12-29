'use client';

import { useState, type FormEvent } from 'react';
import { POS_MODES, settle, upiAddress, type PosMode } from '@ubos/shared';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { toPaise } from '@/lib/money';
import { inTime, POS, priced, rs, type Buyer, type Cart, type Paid, type Receipt } from '@/lib/pos';
import { t } from '@/lib/i18n';
import { UpiQr } from './UpiQr';
import type { Till } from './useTill';

const NOBODY: Buyer = { name: '', mobile: '', gstin: '', address: '' };
const NOTES = [100, 200, 500, 2000];

/** Money in, bill out: cash with change, UPI with a QR code, card, or a part of each. */
export function PayWindow({ till, workspaceId, cart, onClose, onDone }: { till: Till; workspaceId: string; cart: Cart; onClose: () => void; onDone: (r: Receipt) => void }) {
  const data = till.data!, total = priced(cart, data).bill.totalPaise;
  const [got, setGot] = useState<Partial<Record<PosMode, string>>>({ cash: '' }), [ref, setRef] = useState<Partial<Record<PosMode, string>>>({}), [b, setB] = useState<Buyer>(NOBODY), [who, setWho] = useState(false), [known, setKnown] = useState<string | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const modes = Object.keys(POS_MODES) as PosMode[], other = modes.filter((m) => m !== 'cash' && got[m] !== undefined).reduce((n, m) => n + (toPaise(got[m]!) ?? 0), 0);
  // An empty cash box means: exactly what is left. That is the most common sale, one press on Enter.
  const cashPaise = got.cash === undefined ? 0 : got.cash === '' ? Math.max(0, total - other) : toPaise(got.cash) ?? 0;
  const given: Paid[] = [...modes.filter((m) => m !== 'cash' && got[m] !== undefined).map((mode) => ({ mode, amountPaise: toPaise(got[mode]!) ?? 0, reference: ref[mode]?.trim() || null })), { mode: 'cash' as const, amountPaise: cashPaise }].filter((g) => g.amountPaise > 0);
  const money = settle(total, given), later = got.cash !== '' && (money?.duePaise ?? 0) > 0;
  const toggle = (m: PosMode) => setGot((g) => {
    if (g[m] !== undefined) { const { [m]: _gone, ...rest } = g; return Object.keys(rest).length ? rest : { cash: '' }; }
    if (m === 'cash') return { ...g, cash: '' };
    const only = g.cash === '' && Object.keys(g).length === 1; // from cash to something else: the whole amount moves
    const rest = total - modes.filter((x) => x !== m && x !== 'cash' && g[x] !== undefined).reduce((n, x) => n + (toPaise(g[x]!) ?? 0), 0) - (g.cash ? toPaise(g.cash) ?? 0 : 0);
    const { cash: c, ...others } = g;
    return { ...(only ? others : { ...others, ...(c !== undefined ? { cash: c } : {}) }), [m]: String(Math.max(0, rest) / 100) };
  });
  const mobile = async (v: string) => {
    const m = v.replace(/[^\d+]/g, '').slice(0, 13);
    setB({ ...b, mobile: m }); setKnown(null);
    if (m.replace(/\D/g, '').length >= 10 && till.online) try { const r = await inTime(api<{ name: string | null }>(`${POS}/customer?mobile=${encodeURIComponent(m)}`, { workspace: workspaceId }), 6); setKnown(r.name); } catch { /* the name can be typed */ }
  };
  const finish = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    // A product scanned into this box by mistake would look like a fortune in cash.
    if ((money?.changePaise ?? 0) > 10_000_00) return setErr(t('Please check the cash given.'));
    setErr(''); setBusy(true);
    const some = Object.values(b).some((x) => x.trim());
    try { onDone(await till.sell(cart, given, some ? { name: b.name.trim(), mobile: b.mobile.trim(), gstin: b.gstin.trim().toUpperCase(), address: b.address.trim() } : null, known)); }
    catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  const upi = got.upi !== undefined ? toPaise(got.upi) ?? 0 : 0, vpa = data.counter.upiVpa;
  return (
    <Popup title={t('To pay: {amount}', { amount: rs(total) })} onClose={busy ? () => {} : onClose} wide>
      <form onSubmit={finish} className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('How it is paid')}>{modes.map((m) => <Button key={m} variant={got[m] !== undefined ? 'primary' : 'outline'} aria-pressed={got[m] !== undefined} onClick={() => toggle(m)}>{t(POS_MODES[m])}</Button>)}</div>
        {modes.filter((m) => got[m] !== undefined).map((m) => (
          <div key={m} className="flex flex-wrap items-end gap-3">
            <Field label={m === 'cash' ? t('Cash given') : t(POS_MODES[m])} className="w-36"><Input autoFocus={m === 'cash'} className="h-11 text-lg" inputMode="decimal" value={got[m]} placeholder={m === 'cash' ? String(Math.max(0, total - other) / 100) : ''} onChange={(e) => setGot({ ...got, [m]: e.target.value.replace(/[^\d.]/g, '') })} /></Field>
            {m === 'cash' ? <span className="flex flex-wrap gap-1 pb-1">{NOTES.filter((n) => n * 100 > total - other).map((n) => <Button key={n} size="sm" variant="outline" onClick={() => setGot({ ...got, cash: String(n) })}>₹{n}</Button>)}</span>
              : <Field label={t('Reference (if any)')} className="min-w-0 flex-1"><Input maxLength={80} value={ref[m] ?? ''} onChange={(e) => setRef({ ...ref, [m]: e.target.value })} /></Field>}
          </div>
        ))}
        {upi > 0 && upi <= total && (vpa ? <div className="flex flex-wrap items-center gap-4"><UpiQr text={upiAddress({ vpa, name: data.seller?.legalName ?? data.counter.name, amountPaise: upi, note: data.counter.name })} /><p className="muted m-0 max-w-56 text-sm">{t('The customer scans this and pays {amount}. Finish the bill when the money has arrived.', { amount: rs(upi) })}</p></div> : <p className="muted m-0 text-sm">{t('Add your UPI ID to the counter to show a QR code here.')}</p>)}
        {!who ? <Button variant="ghost" className="self-start" onClick={() => setWho(true)}>{t('Add the customer')}</Button> : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
            <Field label={t('Mobile number')} hint={known ? t('Known: {name}', { name: known }) : undefined}><Input autoFocus inputMode="tel" value={b.mobile} onChange={(e) => mobile(e.target.value)} /></Field>
            <Field label={t('Name')}><Input maxLength={120} value={b.name} placeholder={known ?? ''} onChange={(e) => setB({ ...b, name: e.target.value })} /></Field>
            <Field label={t('GSTIN (for a company)')}><Input maxLength={15} className="uppercase" value={b.gstin} onChange={(e) => setB({ ...b, gstin: e.target.value })} /></Field>
            <Field label={t('Address')}><Input maxLength={500} value={b.address} onChange={(e) => setB({ ...b, address: e.target.value })} /></Field>
          </div>
        )}
        <div aria-live="polite">{!money ? <p className="m-0 text-bad">{t('That is more than the bill')}</p> : money.changePaise > 0 ? <p className="m-0 text-xl font-bold">{t('Give back {amount}', { amount: rs(money.changePaise) })}</p> : later ? <p className="m-0 text-warn">{t('Still to pay: {amount}', { amount: rs(money.duePaise) })}</p> : null}</div>
        <Message kind="error">{err}</Message>
        <Button type="submit" className="h-12 text-lg" disabled={busy || !money}>{busy ? t('One moment…') : later ? t('Make the bill, the rest later') : t('Finish the bill')}</Button>
      </form>
    </Popup>
  );
}
