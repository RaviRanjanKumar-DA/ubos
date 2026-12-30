'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Badge, Button, Card, DataTable, Field, Input, Message } from '@/components/ui';
import { dayText } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { istDay } from '@/lib/ist';
import { FRESH_NAMES, FRESH_TONE, LOTS, MOVE_NAMES, saveLots, type LotStory } from '@/lib/lots';
import { useApi } from '@/lib/query';

/** The story of one number: where it came from, where it went, and correcting it. */
export function LotCard({ id, onClose, onChange }: { id: string; onClose: () => void; onChange: () => void }) {
  const { data: l, error, refetch } = useApi<LotStory>(`${LOTS}/${id}`);
  const [f, setF] = useState<{ code: string; mfgOn: string; expiresOn: string } | null>(null);
  const [err, setErr] = useState('');
  if (!l) return <Message kind="error">{error?.message}</Message>;
  const save = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { await saveLots(`/${id}`, { code: f!.code, mfgOn: f!.mfgOn || null, expiresOn: f!.expiresOn || null }, 'PUT'); setF(null); refetch(); onChange(); } catch (x) { setErr(errorText(x)); } };
  return (
    <Card title={`${l.product}: ${l.code}`} actions={<>{l.canManage && !f && <Button size="sm" variant="outline" onClick={() => setF({ code: l.code, mfgOn: l.mfgOn ?? '', expiresOn: l.expiresOn ?? '' })}>{t('Correct')}</Button>}<Button size="sm" variant="ghost" onClick={onClose}>{t('Close')}</Button></>}>
      <div className="flex flex-wrap items-center gap-3 text-sm">{l.expiresOn && <span>{t('Expires on')} <b>{dayText(l.expiresOn)}</b></span>}{l.mfgOn && <span>{t('Made on')} <b>{dayText(l.mfgOn)}</b></span>}<Badge tone={FRESH_TONE[l.state]}>{t(FRESH_NAMES[l.state])}</Badge></div>
      <Message kind="error">{err}</Message>
      {f && (
        <form className="my-3 grid items-end gap-3 sm:grid-cols-4" onSubmit={save}>
          <Field label={t('Number')}><Input required maxLength={60} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
          <Field label={t('Made on')}><Input type="date" value={f.mfgOn} onChange={(e) => setF({ ...f, mfgOn: e.target.value })} /></Field>
          <Field label={t('Expires on')}><Input type="date" value={f.expiresOn} onChange={(e) => setF({ ...f, expiresOn: e.target.value })} /></Field>
          <div className="flex gap-2"><Button type="submit">{t('Save')}</Button><Button variant="ghost" onClick={() => setF(null)}>{t('Go back')}</Button></div>
        </form>
      )}
      <DataTable rows={l.moves} rowKey={(m) => m.id} columns={[
        { key: 'at', label: t('When'), render: (m) => <>{dayText(istDay(new Date(m.at)))}<div className="text-xs text-muted-foreground">{m.by}</div></> },
        { key: 'kind', label: t('What'), render: (m) => <>{t(MOVE_NAMES[m.kind] ?? m.kind)} <b>{m.qty > 0 ? `+${m.qty}` : m.qty}</b><div className="text-xs text-muted-foreground">{m.location}</div></> },
        { key: 'who', label: t('From or to'), render: (m) => m.order ? <><Link href={`/app/orders/${m.order.id}`}>{m.order.customer}</Link><div className="text-xs text-muted-foreground">{m.order.number}</div></> : m.bill ? <><Link href={`/app/purchases/bills/${m.bill.id}`}>{m.bill.supplier}</Link><div className="text-xs text-muted-foreground">{m.bill.number}</div></> : <span className="text-xs">{m.note ?? '—'}</span> },
      ]} />
    </Card>
  );
}
