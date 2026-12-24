'use client';

import { useEffect, useState } from 'react';
import { STUDENT_MARKS, type MarkCount, type StudentMark } from '@ubos/shared';
import { dayText, timetableText } from '@/lib/batches';
import { portalApi } from '@/lib/portal';

interface Row { id: string; name: string; course: string; rollNo: number; days: number[]; startTime: string | null; endTime: string | null; room: string | null; teacher: string | null; next: string | null; attendance: MarkCount; recent: { date: string; mark: StudentMark }[] }
const TONE: Record<StudentMark, string> = { present: 'ok', late: 'warn', absent: 'bad', leave: 'grey' };

/** Customer portal: the student's batches with timetable and attendance. Shows nothing when there are none. */
export function PortalBatches({ org }: { org: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { portalApi<Row[]>(org, '/batches').then(setRows).catch(() => setRows([])); }, [org]);
  if (!rows.length) return null;
  return (
    <ul className="portal-list mb-4">
      {rows.map((b) => (
        <li key={b.id}>
          <div className="portal-li-main">
            <b>{b.name}</b>
            <span className="small muted">{[b.course, timetableText(b), b.room, b.teacher].filter(Boolean).join(' · ')}</span>
            {b.next && <span className="small">Next class: {dayText(b.next)}</span>}
            {!!b.recent.length && <details className="small"><summary className="cursor-pointer">Recent classes</summary><span className="mt-2 flex flex-wrap gap-1">{b.recent.map((r) => <span key={r.date} className={`badge ${TONE[r.mark]}`}>{dayText(r.date)}: {STUDENT_MARKS[r.mark]}</span>)}</span></details>}
          </div>
          <div className="portal-li-amt"><b>{b.attendance.percent === null ? '—' : `${b.attendance.percent}%`}</b><span className="small muted">Attendance</span></div>
        </li>
      ))}
    </ul>
  );
}
