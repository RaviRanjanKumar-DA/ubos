'use client';

import { useState } from 'react';
import { AccountSelect } from './AccountSelect';
import { Popup } from '@/components/files/Popup';
import { Button, Field, Input, Message, Tabs } from '@/components/ui';
import { amount, BOOKS, books, dayText, type BooksOpen, type Leg, type StatementRow } from '@/lib/books';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { toPaise } from '@/lib/money';
import { useApi } from '@/lib/query';

/** What a line of the statement was: payments that are in the books, or something new for an account. */
export function LineWindow({ home, line, bank, onClose, onDone }: { home: BooksOpen; line: StatementRow; bank: string; onClose: () => void; onDone: () => void }) {
  const [tab, setTab] = useState<'new' | 'find'>(line.suggestions?.length ? 'find' : 'new'), [q, setQ] = useState(''), [keys, setKeys] = useState<string[]>([]), [account, setAccount] = useState(line.habit ?? ''), [note, setNote] = useState(''), [fee, setFee] = useState(''), [gst, setGst] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const { data: legs } = useApi<Leg[]>(tab === 'find' ? `${BOOKS}/bank/lines/${line.id}/payments?q=${encodeURIComponent(q)}` : null), [seen, setSeen] = useState<Record<string, Leg>>({}), sum = keys.reduce((n, k) => n + (seen[k]?.paise ?? 0), 0);
  const act = async (what: string, body: unknown) => { setBusy(true); setErr(''); try { await books(`/bank/lines/${line.id}/${what}`, 'POST', body); onDone(); } catch (x) { setErr(errorText(x)); setBusy(false); } };
  const gateway = account === 'gateway' && line.paise > 0, gross = line.paise + (toPaise(fee) ?? 0) + (toPaise(gst) ?? 0);
  return (
    <Popup title={amount(line.paise)} onClose={onClose} wide>
      <p className="m-0 mb-4 break-words text-sm text-muted">{dayText(line.day)} · {line.text}{line.ref && ` · ${line.ref}`}</p>
      <Tabs value={tab} onChange={setTab} items={[['new', t('Not in the books yet')], ['find', t('It is in the books')]]} />
      <div className="mt-4 flex flex-col gap-4">
        {tab === 'new' && <>
          <Field label={line.paise > 0 ? t('Where from') : t('What for')} hint={t('If it is a customer’s payment, a purchase or an expense with a bill, enter it on its own page first and choose it here afterwards.')}><AccountSelect accounts={home.accounts} value={account} onChange={setAccount} allow={(a) => a.code !== bank && a.code !== 'earlier' && a.code !== 'stock'} /></Field>
          {(gateway || account === 'bank_charges') && <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">{gateway && <Field label={t('Fee kept back (₹)')} hint={t('It is on the settlement report of your payment gateway.')}><Input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} /></Field>}<Field label={gateway ? t('GST on the fee (₹)') : t('GST in it (₹)')}><Input inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} /></Field></div>}
          {gateway && <p className="m-0 text-sm text-muted">{t('Customers paid {amount} in all.', { amount: amount(gross) })}</p>}
          <Field label={t('Note')} hint={t('Empty: the text of the bank.')}><Input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </>}
        {tab === 'find' && <>
          <Field label={t('Search')}><Input value={q} placeholder={t('Name, number or amount')} onChange={(e) => setQ(e.target.value)} /></Field>
          <ul className="m-0 flex max-h-72 list-none flex-col gap-1 overflow-y-auto p-0">
            {legs?.map((l) => <li key={l.key}><label className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1.5 text-sm"><input type="checkbox" className="mt-1" checked={keys.includes(l.key)} onChange={(e) => { setSeen({ ...seen, [l.key]: l }); setKeys(e.target.checked ? [...keys, l.key] : keys.filter((k) => k !== l.key)); }} /><span className="min-w-0 flex-1">{[l.party, l.ref, t(l.text)].filter(Boolean).join(' · ')}<span className="block text-xs text-muted">{dayText(l.day)} · {t(l.account ?? '')}</span></span><span className="shrink-0 tabular-nums">{amount(l.paise)}</span></label></li>)}
            {legs?.length === 0 && <li className="text-sm text-muted">{t('No payment fits this line.')}</li>}
          </ul>
          <p className={`m-0 text-sm ${sum === line.paise ? 'text-ok' : 'text-muted'}`}>{t('Chosen {sum} of {amount}', { sum: amount(sum), amount: amount(line.paise) })}</p>
        </>}
        <Message kind="error">{err}</Message>
        <div className="flex flex-wrap justify-between gap-3">
          {tab === 'new' ? <Button disabled={busy || !account} onClick={() => void act('file', { account, note, chargesPaise: gateway ? toPaise(fee) ?? 0 : 0, gstPaise: gateway || account === 'bank_charges' ? toPaise(gst) ?? 0 : 0 })}>{t('Write it in the books')}</Button> : <Button disabled={busy || sum !== line.paise} onClick={() => void act('match', { keys })}>{t('These belong together')}</Button>}
          <Button variant="ghost" disabled={busy} onClick={() => void act('ignore', {})}>{t('Leave this line out')}</Button>
        </div>
      </div>
    </Popup>
  );
}
