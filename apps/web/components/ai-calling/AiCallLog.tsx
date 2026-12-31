'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Badge, Button, DataTable, Message, Select } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { lengthText, resultOf, type AiCallRow, type AiCallerRow } from '@/lib/ai-calling';

const when = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Every call of the AI callers: how it went, the summary, and what was said. */
export function AiCallLog({ callers }: { callers: AiCallerRow[] }) {
  const [rows, setRows] = useState<AiCallRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [page, setPage] = useState(0);
  const [caller, setCaller] = useState('');
  const [only, setOnly] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    let on = true;
    setRows(null); setErr('');
    api<{ rows: AiCallRow[]; more: boolean }>(`/api/v1/ai-calling/calls?page=${page}&caller=${caller}&only=${only}`).then((r) => { if (on) { setRows(r.rows); setMore(r.more); } }).catch((e) => { if (on) { setRows([]); setErr(errorText(e)); } });
    return () => { on = false; };
  }, [page, caller, only]);
  const filter = (fn: () => void) => { fn(); setPage(0); };
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <Select className="w-auto" aria-label="AI caller" value={caller} onChange={(e) => filter(() => setCaller(e.target.value))} options={[['', 'All AI callers'], ...callers.map((c) => [c.id, c.name] as [string, string])]} />
        <Select className="w-auto" aria-label="Which calls" value={only} onChange={(e) => filter(() => setOnly(e.target.value))} options={[['', 'All calls'], ['inbound', 'Incoming'], ['outbound', 'Campaign calls'], ['person', 'Needed a person']]} />
      </div>
      <Message kind="error">{err}</Message>
      <DataTable<AiCallRow>
        rows={rows}
        rowKey={(r) => r.id}
        empty="No AI calls yet."
        columns={[
          { key: 'c', label: 'Customer', render: (r) => <span>{r.leadId ? <Link href={`/app/leads/${r.leadId}`}>{r.customer ?? 'Lead'}</Link> : r.phone ?? 'Unknown'}<br /><span className="small muted">{r.direction === 'inbound' ? 'Called us' : 'Campaign'} · {when(r.at)}{r.caller ? ` · ${r.caller}` : ''}</span></span> },
          { key: 'r', label: 'Result', render: (r) => { const x = resultOf(r); return <span><Badge tone={x.tone}>{x.text}</Badge>{r.optOut && <> <Badge tone="warn">No more calls</Badge></>}{r.error && <span className="small muted block">{r.error}</span>}</span>; } },
          { key: 's', label: 'What was said', render: (r) => <span className="small block max-w-xl whitespace-normal break-words">{r.summary ?? '—'}{r.transcript && <details><summary className="cursor-pointer">Transcript</summary><span className="block whitespace-pre-wrap">{r.transcript}</span></details>}</span> },
          { key: 'l', label: 'Length', align: 'right', render: (r) => lengthText(r.durationSec) },
        ]}
      />
      {(page > 0 || more) && <div className="mt-3 flex gap-2"><Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>Newer</Button><Button size="sm" variant="outline" disabled={!more} onClick={() => setPage(page + 1)}>Older</Button></div>}
    </>
  );
}
