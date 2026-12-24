'use client';

import { useState } from 'react';
import type { ReturnKind } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { Badge, Button, Card, Field, Input, Message } from '@/components/ui';
import { dayText } from '@/lib/business';
import { downloadFile, errorText } from '@/lib/download';
import { GST, gst, RETURN_NAMES, type GstReport } from '@/lib/gst-returns';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';

/** The state of one return: when it is due, its downloads, and the mark that it was filed on the GST portal. */
export function FiledBox({ r, kind, today, canFile, reload }: { r: GstReport; kind: ReturnKind; today: string; canFile: boolean; reload: () => void }) {
  const [f, setF] = useState<{ filedOn: string; arn: string } | null>(null);
  const [err, setErr] = useState('');
  const filed = r.filed.find((x) => x.kind === kind), due = kind === 'gstr3b' ? r.dueOn.gstr3b : r.dueOn.gstr1, name = RETURN_NAMES[kind], q = `gstin=${r.gstin}&period=${r.period}`;
  const run = async (job: () => Promise<unknown>) => { setErr(''); try { await job(); setF(null); reload(); } catch (x) { setErr(errorText(x)); } };
  const get = (file: string, type?: string) => downloadFile(`${GST}/${file}?${q}`, `${file.replace('.', `-${r.gstin}-${r.period}.`)}`, type).catch((x) => setErr(errorText(x)));
  const now = r.figures[kind] ?? {}, changed = filed && Object.entries(filed.figures).some(([k, v]) => now[k] !== v);
  return (
    <Card title={name} actions={<>
      {kind !== 'gstr3b' && r.complete && <Button size="sm" variant="outline" onClick={() => void get('gstr1.json', 'application/json')}>{t('File for the GST portal (JSON)')}</Button>}
      <Button size="sm" variant="outline" onClick={() => void get(kind === 'gstr3b' ? 'gstr3b.csv' : 'gstr1.csv')}>{t('Excel list (CSV)')}</Button>
      {canFile && r.complete && r.over && !filed && !f && <Button size="sm" onClick={() => setF({ filedOn: today, arn: '' })}>{t('Mark as filed')}</Button>}
    </>}>
      <Message kind="error">{err}</Message>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {filed ? <Badge tone="ok">{t('Filed on {day}', { day: dayText(filed.filedOn) })}</Badge> : <Badge tone={!r.over ? 'grey' : due < today ? 'bad' : 'warn'}>{t('Due on {day}', { day: dayText(due) })}</Badge>}
        {filed?.arn && <span>ARN {filed.arn}</span>}
        {!r.over && <span className="text-muted-foreground">{t('This period is still running, so the figures will change.')}</span>}
        {filed && canFile && r.complete && <Button size="sm" variant="ghost" onClick={async () => { if (await askConfirm(t('Take the mark back? This changes nothing on the GST portal.'))) await run(() => gst(`/filed/${filed.id}`, 'DELETE')); }}>{t('Take the mark back')}</Button>}
      </div>
      {changed && <Message>{t('The figures have changed since it was filed: tax {then} then, {now} now.', { then: inr(filed.figures.taxPaise, 2), now: inr(now.taxPaise, 2) })}</Message>}
      {f && (
        <form className="grid items-end gap-3 sm:grid-cols-[12rem_1fr_auto]" onSubmit={(e) => { e.preventDefault(); void run(() => gst('/filed', 'POST', { gstin: r.gstin, kind, period: r.period, filedOn: f.filedOn, arn: f.arn || null })); }}>
          <Field label={t('Filed on')}><Input required type="date" max={today} value={f.filedOn} onChange={(e) => setF({ ...f, filedOn: e.target.value })} /></Field>
          <Field label={t('ARN from the portal (optional)')}><Input maxLength={15} value={f.arn} onChange={(e) => setF({ ...f, arn: e.target.value })} /></Field>
          <div className="flex gap-2"><Button type="submit">{t('Save')}</Button><Button variant="ghost" onClick={() => setF(null)}>{t('Go back')}</Button></div>
        </form>
      )}
    </Card>
  );
}
