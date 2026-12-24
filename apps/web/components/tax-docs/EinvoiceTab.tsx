'use client';

import { useState } from 'react';
import Link from 'next/link';
import { readIrnFile, type EinvoiceGap } from '@ubos/shared';
import { askText } from '@/components/Dialogs';
import { AddressForm } from '@/components/tax-docs/AddressForm';
import { EinvoiceSettings } from '@/components/tax-docs/EinvoiceSettings';
import { IrnForm } from '@/components/tax-docs/IrnForm';
import { Badge, Button, Card, DataTable, Empty, Message, Select } from '@/components/ui';
import { dayText } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { useApi } from '@/lib/query';
import { EINV, saveJson, send, type AnswerResult, type DoneDoc, type EinvoiceStart, type WaitingDoc } from '@/lib/tax-docs';

const GAPS: Record<EinvoiceGap, string> = { SELLER_ADDRESS: 'Our address', BUYER_ADDRESS: 'Customer’s address', HSN: 'HSN code of 6 digits missing', NUMBER: 'Bill number does not fit', TOO_OLD: 'Older than 30 days' };
const NAMES = { INV: 'Invoice', CRN: 'Credit note', DBN: 'Debit note' } as const;
const PORTAL = 'https://einvoice1.gst.gov.in';

/** Bills that need a number from the e-invoice portal: make the file, upload it there, bring the answer back. */
export function EinvoiceTab({ version }: { version: unknown }) {
  const list = useApi<EinvoiceStart>(EINV, { deps: [version] });
  const [own, setOwn] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [address, setAddress] = useState('');
  const [typing, setTyping] = useState<WaitingDoc | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'notice'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const d = list.data;
  if (!d) return <Message kind="error">{list.error?.message}</Message>;
  if (!d.settings.length) return <Empty>{t('No GSTIN yet.')} <Link href="/app/invoices">{t('Add it under Invoices, Billing details.')}</Link></Empty>;
  const on = d.settings.filter((s) => s.eInvoice !== 'none'), gstin = own || on[0]?.gstin || '';
  const waiting = d.waiting.filter((w) => w.seller.gstin === gstin), ready = waiting.filter((w) => !w.gaps.length), chosen = ready.filter((w) => picked.includes(w.id));
  const run = async (job: () => Promise<string | void>) => { setBusy(true); setMsg(null); try { const text = await job(); if (text) setMsg({ kind: 'notice', text }); list.refetch(); } catch (x) { setMsg({ kind: 'error', text: errorText(x) }); } finally { setBusy(false); } };
  const makeFile = () => run(async () => {
    saveJson(await send(`${EINV}/file`, { docs: chosen.map((w) => ({ type: w.type, id: w.id })) }), `e-invoices-${gstin}-${d.today}.json`);
    setPicked([]);
    return t('The file is saved on this device. Upload it on the portal under Bulk Upload, then bring its answer back here.');
  });
  const readAnswer = (file: File | undefined) => file && run(async () => {
    const all = readIrnFile(await file.text()), sum: AnswerResult = { registered: [], already: [], unknown: [] };
    if (!all.length) throw new Error(t('No e-invoice number found in this file. Take the JSON file the portal gives after the upload.'));
    for (let i = 0; i < all.length; i += 40) {
      const r = await send<AnswerResult>(`${EINV}/answers`, { answers: all.slice(i, i + 40).map((a) => ({ ...a, irn: a.irn.toLowerCase() })) });
      for (const k of ['registered', 'already', 'unknown'] as const) sum[k].push(...r[k]);
    }
    return [t('Bills that got their number: {n}.', { n: sum.registered.length }), sum.already.length && t('{n} had it already.', { n: sum.already.length }), sum.unknown.length && t('No waiting bill fits: {list}.', { list: sum.unknown.slice(0, 10).join(', ') })].filter(Boolean).join(' ');
  });
  const cancel = async (e: DoneDoc) => { const reason = await askText(t('Why was it cancelled on the portal? Do this only after cancelling it there.')); if (reason) await run(async () => { await send(`${EINV}/${e.id}/cancel`, { reason }); }); };
  const gap = (w: WaitingDoc, g: EinvoiceGap) => {
    const whose = g === 'SELLER_ADDRESS' ? w.seller.gstin : g === 'BUYER_ADDRESS' ? w.buyer.gstin : null;
    return whose ? <Button key={g} size="sm" variant="outline" onClick={() => setAddress(whose)}>{t(GAPS[g])}</Button> : <Badge key={g} tone="bad">{t(GAPS[g])}</Badge>;
  };
  const known = address ? [d.addresses.find((a) => a.gstin === address), ...d.waiting.flatMap((w) => [w.seller, w.buyer]).filter((p) => p.gstin === address)].find(Boolean) : undefined;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Message kind={msg?.kind ?? 'notice'}>{msg?.text}</Message>
      <EinvoiceSettings d={d} onAddress={setAddress} reload={list.refetch} />
      {address && <AddressForm key={address} gstin={address} start={{ address: known?.address ?? '', place: known?.place ?? '', pincode: known?.pincode ?? '' }} onDone={(saved) => { setAddress(''); if (saved) list.refetch(); }} />}
      {typing && <IrnForm key={typing.id} doc={typing} onDone={(saved) => { setTyping(null); if (saved) list.refetch(); }} />}
      {on.length > 0 && (
        <Card title={t('Waiting for a number')} actions={<>
          {on.length > 1 && <Select aria-label="GSTIN" value={gstin} options={on.map((s) => [s.gstin, s.gstin])} onChange={(e) => { setOwn(e.target.value); setPicked([]); }} />}
          <Button size="sm" disabled={busy || !chosen.length} onClick={() => void makeFile()}>{t('Make the file ({n})', { n: chosen.length })}</Button>
          <label className="btn outline sm cursor-pointer">{t('Bring the answer back')}<input type="file" accept=".json,application/json" className="sr-only" onChange={(e) => { void readAnswer(e.target.files?.[0]); e.target.value = ''; }} /></label>
          <a className="btn ghost sm" href={PORTAL} target="_blank" rel="noopener noreferrer">{t('Open the portal')}</a>
        </>}>
          {ready.length > 1 && <Button size="sm" variant="ghost" onClick={() => setPicked(chosen.length === ready.length ? [] : ready.map((w) => w.id))}>{chosen.length === ready.length ? t('Choose none') : t('Choose all that are ready')}</Button>}
          <DataTable rows={waiting} rowKey={(w) => w.id} empty={t('No bill is waiting.')} columns={[
            { key: 'pick', label: '', render: (w) => <input type="checkbox" aria-label={w.number} disabled={!!w.gaps.length} checked={picked.includes(w.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, w.id] : picked.filter((x) => x !== w.id))} /> },
            { key: 'number', label: t('Number'), render: (w) => <><Link href={`/app/invoices/${w.invoiceId}`}>{w.number}</Link><div className="text-xs text-muted-foreground">{t(NAMES[w.type])} · {dayText(w.day)}</div></> },
            { key: 'name', label: t('Customer'), render: (w) => w.name },
            { key: 'total', label: t('Amount'), align: 'right', render: (w) => inr(w.totalPaise, 2) },
            { key: 'state', label: t('To do'), render: (w) => <div className="flex flex-wrap items-center gap-1">
              {w.gaps.map((g) => gap(w, g))}
              {!w.gaps.length && <Badge tone={w.sentAt ? 'warn' : 'ok'}>{w.sentAt ? t('File made, answer awaited') : t('Ready')}</Badge>}
              {w.daysLeft !== null && w.daysLeft >= 0 && w.daysLeft <= 10 && <Badge tone="warn">{t('{n} days left', { n: w.daysLeft })}</Badge>}
              <Button size="sm" variant="ghost" onClick={() => setTyping(w)}>{t('Type the number')}</Button>
            </div> },
          ]} />
          {waiting.some((w) => w.gaps.includes('HSN')) && <p className="mb-0 text-sm text-muted-foreground">{t('An issued bill cannot be changed. For a missing HSN code, cancel the bill and make it again with the code.')}</p>}
        </Card>
      )}
      {d.done.length > 0 && (
        <Card title={t('Registered')}>
          <DataTable rows={d.done} rowKey={(e) => e.id} columns={[
            { key: 'number', label: t('Number'), render: (e) => <><Link href={`/app/invoices/${e.invoiceId}`}>{e.number}</Link><div className="text-xs text-muted-foreground">{t(NAMES[e.docType])}</div></> },
            { key: 'name', label: t('Customer'), render: (e) => e.name },
            { key: 'irn', label: 'IRN', render: (e) => <span title={e.irn} className="font-mono text-xs">{e.irn.slice(0, 12)}…{e.ackNo && <div>{t('Ack. no.')} {e.ackNo}</div>}</span> },
            { key: 'status', label: t('Status'), render: (e) => e.status === 'cancelled' ? <><Badge tone="bad">{t('Cancelled')}</Badge><div className="text-xs">{e.cancelReason}</div></> : <Badge tone={e.hasQr ? 'ok' : 'warn'}>{e.hasQr ? t('Number and QR code') : t('Number without QR code')}</Badge> },
            { key: 'do', label: '', align: 'right', render: (e) => e.status === 'registered' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void cancel(e)}>{t('Cancelled on the portal')}</Button> },
          ]} />
        </Card>
      )}
    </div>
  );
}
