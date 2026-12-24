'use client';

import { useState } from 'react';
import { DUE_KINDS, REPEATS } from '@ubos/shared';
import { Badge, Button, Card, DataTable, Field, Input, Message, Select } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { biz, dayText, type DateRow, type DatesView } from '@/lib/business';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

function When({ d }: { d: DateRow }) {
  if (d.done) return <Badge tone="ok">{t('Done on {date}', { date: dayText(d.done.on) })}</Badge>;
  if (d.daysLeft < 0) return <Badge tone="bad">{t('{n} days late', { n: -d.daysLeft })}</Badge>;
  if (d.daysLeft === 0) return <Badge tone="bad">{t('Today')}</Badge>;
  return <Badge tone={d.daysLeft <= 7 ? 'warn' : 'grey'}>{t('in {n} days', { n: d.daysLeft })}</Badge>;
}

/** What to file by when: GST, TDS, PF, income tax and company dates from the business details, plus own dates. */
export function DatesTab({ data, hasProfile, canManage, reload }: { data: DatesView | null; hasProfile: boolean; canManage: boolean; reload: () => void }) {
  const [view, setView] = useState<'open' | 'done'>('open');
  const [filing, setFiling] = useState<{ key: string; title: string; doneOn: string; reference: string } | null>(null);
  const [own, setOwn] = useState({ title: '', firstOn: '', repeat: 'none' });
  const [err, setErr] = useState('');
  const run = async (job: () => Promise<unknown>) => { setErr(''); try { await job(); reload(); return true; } catch (x) { setErr(errorText(x)); return false; } };
  const file = async (e: React.FormEvent) => {
    e.preventDefault();
    if (filing && await run(() => biz('/filings', 'POST', { key: filing.key, doneOn: filing.doneOn, reference: filing.reference.trim() || null }))) setFiling(null);
  };
  const add = async (e: React.FormEvent) => { e.preventDefault(); if (await run(() => biz('/dates', 'POST', own))) setOwn({ title: '', firstOn: '', repeat: 'none' }); };
  const remove = async (id: string) => { if (await askConfirm(t('Remove this date? Its reminders stop.'))) await run(() => biz(`/dates/${id}`, 'DELETE')); };
  const rows = data ? data.dates.filter((d) => (view === 'done') === !!d.done) : null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Message kind="error">{err}</Message>
      {!hasProfile && <Message>{t('Fill in your business details in the first tab to see GST, TDS and other dates.')}</Message>}
      {filing && (
        <Card title={t('Mark as done: {title}', { title: filing.title })}>
          <form onSubmit={file} className="grid gap-3 md:grid-cols-3">
            <Field label={t('Done on')}><Input required type="date" max={data?.today} value={filing.doneOn} onChange={(e) => setFiling({ ...filing, doneOn: e.target.value })} /></Field>
            <Field label={t('Reference number (optional)')}><Input maxLength={80} value={filing.reference} onChange={(e) => setFiling({ ...filing, reference: e.target.value })} /></Field>
            <div className="flex items-end gap-2"><Button type="submit">{t('Save')}</Button><Button variant="ghost" onClick={() => setFiling(null)}>{t('Cancel')}</Button></div>
          </form>
        </Card>
      )}
      <Card title={t('Next 4 months')} actions={<Select aria-label={t('Show')} className="max-w-32" value={view} onChange={(e) => setView(e.target.value as 'open' | 'done')} options={[['open', t('To do')], ['done', t('Done')]]} />}>
        <DataTable rows={rows} rowKey={(d) => d.key} empty={t('Nothing here.')} columns={[
          { key: 'd', label: t('Date'), render: (d) => <><b className="block whitespace-nowrap">{dayText(d.dueOn)}</b><When d={d} /></> },
          { key: 't', label: t('What'), render: (d) => <>{t(d.title)}<div className="text-xs text-muted-foreground">{t(DUE_KINDS[d.kind])}{d.period ? ` · ${t(d.period)}` : ''}{d.done?.reference ? ` · ${d.done.reference}` : ''}</div></> },
          { key: 'a', label: '', align: 'right', render: (d) => (!canManage ? null : d.done
            ? <Button variant="ghost" size="sm" onClick={() => run(() => biz('/filings/undo', 'POST', { key: d.key }))}>{t('Undo')}</Button>
            : <Button variant="outline" size="sm" onClick={() => setFiling({ key: d.key, title: t(d.title), doneOn: data!.today, reference: '' })}>{t('Mark as done')}</Button>) },
        ]} />
        <p className="mt-3 text-xs text-muted-foreground">{t('These are the usual dates. The government sometimes extends them. You are reminded a week before, the day before and on the day.')}</p>
      </Card>
      <Card title={t('Your own dates')}>
        {canManage && (
          <form onSubmit={add} className="mb-4 grid gap-3 md:grid-cols-4">
            <Field label={t('What')}><Input required minLength={2} maxLength={120} value={own.title} onChange={(e) => setOwn({ ...own, title: e.target.value })} placeholder={t('Shop rent, licence renewal…')} /></Field>
            <Field label={t('First date')}><Input required type="date" value={own.firstOn} onChange={(e) => setOwn({ ...own, firstOn: e.target.value })} /></Field>
            <Field label={t('Repeat')}><Select value={own.repeat} onChange={(e) => setOwn({ ...own, repeat: e.target.value })} options={Object.entries(REPEATS).map(([k, v]) => [k, t(v)])} /></Field>
            <div className="flex items-end"><Button type="submit">{t('Add')}</Button></div>
          </form>
        )}
        <DataTable rows={data?.own ?? null} rowKey={(o) => o.id} empty={t('No own dates yet.')} columns={[
          { key: 't', label: t('What'), render: (o) => o.title },
          { key: 'd', label: t('First date'), render: (o) => dayText(o.firstOn) },
          { key: 'r', label: t('Repeat'), render: (o) => t(REPEATS[o.repeat]) },
          { key: 'a', label: '', align: 'right', render: (o) => (canManage ? <Button variant="ghost" size="sm" onClick={() => remove(o.id)}>{t('Remove')}</Button> : null) },
        ]} />
      </Card>
    </div>
  );
}
