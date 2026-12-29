'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useShell } from '@/components/AppShell';
import { CheckFirst } from '@/components/gst/CheckFirst';
import { FiledBox } from '@/components/gst/FiledBox';
import { Gstr1View } from '@/components/gst/Gstr1View';
import { Gstr3bView } from '@/components/gst/Gstr3bView';
import { Card, Empty, Field, Message, PageHeader, Select, Tabs } from '@/components/ui';
import { errorText } from '@/lib/download';
import { GST, gst, periodOptions, type GstReport, type GstStart } from '@/lib/gst-returns';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { lastPeriod } from '@ubos/shared';

/** GSTR-1 and GSTR-3B of a month or quarter (8.21), ready to compare, download and mark as filed. */
export default function GstReturnsPage() {
  const { version } = useShell();
  const start = useApi<GstStart>(GST, { deps: [version] });
  const [pick, setPick] = useState({ gstin: '', period: '' });
  const [tab, setTab] = useState<'gstr1' | 'gstr3b'>('gstr1');
  const [err, setErr] = useState('');
  const d = start.data, own = d?.gstins.find((g) => g.gstin === pick.gstin) ?? d?.gstins[0];
  const periods = d && own ? periodOptions(d.today, own.quarterly) : [];
  const period = pick.period || (d && own ? lastPeriod(d.today, own.quarterly) : '');
  const report = useApi<GstReport>(own ? `${GST}/report?gstin=${own.gstin}&period=${period}` : null, { deps: [version, own?.quarterly, own?.aboveFiveCrore] });
  const r = report.data, canFile = !!d?.canFile && !!own?.complete;
  const save = async (change: Partial<GstStart['gstins'][number]>) => {
    setErr('');
    try { await gst('/settings', 'PUT', { gstin: own!.gstin, quarterly: own!.quarterly, aboveFiveCrore: own!.aboveFiveCrore, ...change }); setPick({ gstin: own!.gstin, period: '' }); start.refetch(); } catch (x) { setErr(errorText(x)); }
  };
  const box = (kind: 'gstr1' | 'gstr3b' | 'iff') => <FiledBox key={`${kind}${period}`} r={r!} kind={kind} today={d!.today} canFile={canFile} reload={report.refetch} />;
  return (
    <>
      <PageHeader title={t('GST returns')} note={t('GSTR-1 and GSTR-3B from your bills. UBOS prepares them; you or your accountant file them on gst.gov.in.')} />
      <Message kind="error">{err || start.error?.message || report.error?.message}</Message>
      {d && !own && <Empty>{t('No GSTIN yet.')} <Link href="/app/invoices">{t('Add it under Invoices, Billing details.')}</Link></Empty>}
      {d && own && (
        <div className="flex flex-col gap-4">
          <Card>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="GSTIN" hint={own.lines.join(', ')}><Select value={own.gstin} options={d.gstins.map((g) => [g.gstin, g.gstin])} onChange={(e) => setPick({ gstin: e.target.value, period: '' })} /></Field>
              <Field label={t('Period')}><Select value={period} options={periods} onChange={(e) => setPick({ gstin: own.gstin, period: e.target.value })} /></Field>
              <Field label={t('You file')} hint={t('Quarterly is possible up to ₹5 crore turnover.')}><Select disabled={!canFile} value={own.quarterly ? 'q' : 'm'} options={[['m', t('Every month')], ['q', t('Every quarter (QRMP)')]]} onChange={(e) => void save({ quarterly: e.target.value === 'q' })} /></Field>
              <Field label={t('Turnover last year')} hint={t('Decides how long the HSN code has to be.')}><Select disabled={!canFile} value={own.aboveFiveCrore ? 'y' : 'n'} options={[['n', t('Up to ₹5 crore')], ['y', t('Above ₹5 crore')]]} onChange={(e) => void save({ aboveFiveCrore: e.target.value === 'y' })} /></Field>
            </div>
          </Card>
          {r && <>
            <CheckFirst r={r} />
            {r.iff ? <>{box('iff')}<Gstr1View r={r} /></> : <>
              <Tabs value={tab} onChange={setTab} items={[['gstr1', t('GSTR-1 (sales)')], ['gstr3b', t('GSTR-3B (tax to pay)')]]} />
              {box(tab)}
              {tab === 'gstr1' ? <Gstr1View r={r} /> : <Gstr3bView r={r} />}
            </>}
          </>}
        </div>
      )}
    </>
  );
}
