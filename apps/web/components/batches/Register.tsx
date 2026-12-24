'use client';

import { useState } from 'react';
import type { StudentMark } from '@ubos/shared';
import { dayText, type Batch, type MonthSheet } from '@/lib/batches';
import { downloadFile } from '@/lib/download';
import { t } from '@/lib/i18n';
import { useApi } from '@/lib/query';
import { Button, Card, Empty, Input, Message } from '@/components/ui';

const LOOK: Record<StudentMark, [string, string]> = { present: ['P', 'text-ok'], late: ['L', 'text-warn'], absent: ['A', 'font-bold text-bad'], leave: ['V', 'text-muted-foreground'] };

/** The month as a register: one column per class day. */
export function Register({ batch }: { batch: Batch }) {
  const [month, setMonth] = useState(batch.today.slice(0, 7));
  const path = `/api/v1/batches/${batch.id}/register`;
  const { data, error } = useApi<MonthSheet>(`${path}?month=${month}`);
  return (
    <Card title={t('Month register')} actions={<><Input type="month" aria-label={t('Month')} className="w-40" max={batch.today.slice(0, 7)} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /><Button size="sm" variant="outline" disabled={!data?.days.length} onClick={() => downloadFile(`${path}.csv?month=${month}`, `attendance-${month}.csv`)}>{t('Download')}</Button></>}>
      <Message kind="error">{error?.message}</Message>
      {data && !data.days.length && <Empty>{t('No attendance taken in this month.')}</Empty>}
      {!!data?.days.length && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead><tr className="text-left text-xs text-muted-foreground"><th className="sticky left-0 bg-card p-2 font-medium">{t('Student')}</th>{data.days.map((d) => <th key={d.date} className="p-2 text-center font-medium" title={`${dayText(d.date)}${d.note ? `: ${d.note}` : ''}`}>{Number(d.date.slice(8))}</th>)}<th className="p-2 text-right font-medium">%</th></tr></thead>
              <tbody>{data.rows.map((r) => (
                <tr key={r.id} className="border-0 border-t border-solid border-border">
                  <td className="sticky left-0 bg-card p-2 whitespace-nowrap">{r.rollNo}. {r.name}</td>
                  {r.marks.map((m, i) => <td key={data.days[i].date} className={`p-2 text-center ${m ? LOOK[m][1] : 'text-muted-foreground'}`}>{m ? LOOK[m][0] : data.days[i].held ? '·' : '–'}</td>)}
                  <td className="p-2 text-right font-semibold tabular-nums">{r.percent === null ? '—' : `${r.percent}%`}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <p className="mt-3 mb-0 text-xs text-muted-foreground">{t('P present, L late, A absent, V on leave, – no class. Late counts as present; days on leave are left out of the percentage.')}</p>
        </>)}
    </Card>
  );
}
