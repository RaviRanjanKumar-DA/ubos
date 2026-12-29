'use client';

import { useState, type FormEvent } from 'react';
import { AccountSelect } from './AccountSelect';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input, Message, Select } from '@/components/ui';
import { amount, books, BOOKS, type BooksOpen } from '@/lib/books';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { toPaise } from '@/lib/money';
import { useApi } from '@/lib/query';
import { ENTRY_KINDS, type EntryKind } from '@ubos/shared';

type Kind = Exclude<EntryKind, 'opening'>;
const HINTS: Record<Kind, string> = { in: 'A loan, interest, the owner’s own money: anything that came in and is not a customer’s payment.', out: 'Taken out by the owner, a loan paid back, GST or TDS paid to the government, something bought to keep.', move: 'Cash paid into the bank, or money sent from one bank account to another.', journal: 'For your accountant: any accounts, debit and credit.', stock: 'What the goods you have are worth today, at the price you paid. The difference goes into the profit.' };

/** An entry by hand. Customers' payments, expenses and purchases are entered on their own pages. */
export function EntryForm({ home, first = 'in', onClose, onDone }: { home: BooksOpen; first?: Kind; onClose: () => void; onDone: (number: string) => void }) {
  const [kind, setKind] = useState<Kind>(first), [f, setF] = useState({ day: home.today, note: '', money: 'bank', account: '', from: 'cash', to: 'bank', rupees: '', gst: '' }), [lines, setLines] = useState([{ a: '', dr: '', cr: '' }, { a: '', dr: '', cr: '' }]), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const { data: value } = useApi<{ paise: number; products: number; withoutPrice: number }>(kind === 'stock' ? `${BOOKS}/stock-value` : null);
  const set = (x: Partial<typeof f>) => setF({ ...f, ...x }), free = (a: { code: string }) => a.code !== 'earlier' && a.code !== 'stock', sum = (k: 'dr' | 'cr') => lines.reduce((n, l) => n + (toPaise(l[k]) ?? 0), 0), two = 'grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2';
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const base = { kind, day: f.day, note: f.note }, paise = toPaise(f.rupees) ?? 0;
    const body = kind === 'move' ? { ...base, from: f.from, to: f.to, paise } : kind === 'stock' ? { ...base, paise } : kind === 'journal' ? { ...base, lines: lines.filter((l) => l.a).map((l) => ({ a: l.a, p: (toPaise(l.dr) ?? 0) - (toPaise(l.cr) ?? 0) })) } : { ...base, money: f.money, account: f.account, paise, gstPaise: toPaise(f.gst) ?? 0 };
    try { onDone((await books<{ number: string }>('/entries', 'POST', body)).number); } catch (x) { setErr(errorText(x)); setBusy(false); }
  };
  const rupees = (label = t('Amount (₹)')) => <Field label={label}><Input inputMode="decimal" required value={f.rupees} onChange={(e) => set({ rupees: e.target.value })} /></Field>;
  return (
    <Popup title={t('New entry')} onClose={onClose} wide={kind === 'journal'}>
      <form onSubmit={(e) => void save(e)} className="flex flex-col gap-4">
        <Field label={t('What happened?')} hint={t(HINTS[kind])}><Select value={kind} onChange={(e) => setKind(e.target.value as Kind)} options={(Object.keys(HINTS) as Kind[]).map((k) => [k, t(ENTRY_KINDS[k])])} /></Field>
        <div className={two}>
          <Field label={t('Date')}><Input type="date" required min={home.startsOn} max={home.today} value={f.day} onChange={(e) => set({ day: e.target.value })} /></Field>
          {(kind === 'in' || kind === 'out') && <><Field label={kind === 'in' ? t('Into') : t('From account')}><AccountSelect accounts={home.accounts} allow={(a) => a.money} value={f.money} onChange={(money) => set({ money })} /></Field>{rupees()}<Field label={kind === 'in' ? t('Where from') : t('What for')}><AccountSelect accounts={home.accounts} allow={(a) => !a.money && free(a)} value={f.account} onChange={(account) => set({ account })} /></Field>{kind === 'out' && <Field label={t('GST in it (₹)')} hint={t('Only if you may take it back. Otherwise leave it empty.')}><Input inputMode="decimal" value={f.gst} onChange={(e) => set({ gst: e.target.value })} /></Field>}</>}
          {kind === 'move' && <>{rupees()}<Field label={t('From account')}><AccountSelect accounts={home.accounts} allow={(a) => a.money} value={f.from} onChange={(from) => set({ from })} /></Field><Field label={t('To account')}><AccountSelect accounts={home.accounts} allow={(a) => a.money} value={f.to} onChange={(to) => set({ to })} /></Field></>}
          {kind === 'stock' && rupees(t('Value of the stock (₹)'))}
        </div>
        {kind === 'stock' && !!value?.products && <p className="m-0 text-sm text-muted">{t('At the last purchase price your stock in UBOS is worth {amount}.', { amount: amount(value.paise) })} {!!value.withoutPrice && t('{n} products have no purchase price yet.', { n: value.withoutPrice })} <Button size="sm" variant="outline" onClick={() => set({ rupees: String(value.paise / 100) })}>{t('Take this')}</Button></p>}
        {kind === 'journal' && (
          <div className="flex flex-col gap-2">
            {lines.map((l, i) => { const put = (x: Partial<typeof l>) => setLines(lines.map((y, j) => (j === i ? { ...y, ...x } : y))); return (
              <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
                <div className="col-span-2 sm:col-span-1"><AccountSelect label={t('Account')} accounts={home.accounts} allow={free} value={l.a} onChange={(a) => put({ a })} /></div>
                <Input inputMode="decimal" aria-label={t('Debit')} placeholder={t('Debit')} value={l.dr} onChange={(e) => put({ dr: e.target.value, cr: '' })} /><Input inputMode="decimal" aria-label={t('Credit')} placeholder={t('Credit')} value={l.cr} onChange={(e) => put({ cr: e.target.value, dr: '' })} />
              </div>
            ); })}
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm"><Button size="sm" variant="outline" onClick={() => setLines([...lines, { a: '', dr: '', cr: '' }])}>{t('Add a line')}</Button><span className={sum('dr') === sum('cr') ? 'text-ok' : 'text-bad'}>{t('Debit {dr}, credit {cr}', { dr: amount(sum('dr')), cr: amount(sum('cr')) })}</span></div>
          </div>
        )}
        <Field label={t('Note')}><Input required minLength={2} maxLength={300} value={f.note} placeholder={t('e.g. HDFC loan for the car')} onChange={(e) => set({ note: e.target.value })} /></Field>
        <Message kind="error">{err}</Message>
        <div><Button type="submit" disabled={busy}>{t('Save the entry')}</Button></div>
      </form>
    </Popup>
  );
}
