'use client';

import { useEffect, useMemo, useState } from 'react';
import { readCallNumbers } from '@ubos/shared';
import { api, ApiError } from '@/lib/api';
import { Field, Input, Select, Tabs } from '@/components/ui';
import { filterBody, type AudienceForm, type CallOptions, type CallPurpose, type Source } from '@/lib/calling';
import { Pick } from './Pick';

const SOURCES: [Source, string][] = [['new', 'New customers'], ['existing', 'Existing customers'], ['both', 'Both'], ['paste', 'Paste numbers']];
const NOTE: Record<Source, string> = {
  new: 'Open leads of people who have not bought in this business line yet.',
  existing: 'People with a won lead or a bill in this business line.',
  both: 'Everyone except lost leads. Each customer comes once, even with several leads.',
  paste: 'One customer per line: name, mobile number, city. Copying from Excel works. Known numbers are matched, new ones become leads.',
};

/** Who is called: customers chosen from UBOS, or a pasted list. `onReady` says whether there is anyone to call. */
export function AudienceFields({ opts, value, purpose, onChange, onReady }: { opts: CallOptions; value: AudienceForm; purpose: CallPurpose; onChange: (v: AudienceForm) => void; onReady: (ok: boolean) => void }) {
  const { source, filter } = value;
  const [count, setCount] = useState<{ leads: number; refused: number; max: number } | null>(null);
  const [err, setErr] = useState('');
  const pasted = useMemo(() => readCallNumbers(source === 'paste' ? value.text : ''), [source, value.text]);
  const set = (p: Partial<typeof filter>) => onChange({ ...value, filter: { ...filter, ...p } });
  const go = (s: Source) => onChange({ ...value, source: s, filter: { ...filter, stageIds: [] } });

  useEffect(() => {
    if (source === 'paste') { onReady(pasted.rows.length > 0); return; }
    setCount(null); setErr(''); onReady(false);
    let gone = false;
    const t = setTimeout(() => api<{ leads: number; refused: number; max: number }>('/api/v1/call-campaigns/preview', { method: 'POST', body: { filter: filterBody(filter), audience: source, purpose } })
      .then((r) => { if (!gone) { setCount(r); onReady((r.leads > 0 && r.leads <= r.max) || (source !== 'new' && value.billed)); } })
      .catch((e) => { if (!gone) setErr(e instanceof ApiError ? e.message : 'Could not count'); }), 300);
    return () => { gone = true; clearTimeout(t); };
  }, [source, filter, purpose, pasted, value.billed, onReady]);

  return (
    <>
      <Tabs value={source} onChange={go} items={opts.canImport ? SOURCES : SOURCES.slice(0, 3)} />
      <p className="small muted mt-0">{NOTE[source]}</p>
      {source === 'paste' ? (
        <>
          <Field label="Customers"><textarea className="input" rows={7} value={value.text} onChange={(e) => onChange({ ...value, text: e.target.value })} placeholder={'Asha Verma, 98765 43210, Pune\nRavi Kumar, 98765 43211'} /></Field>
          <p className="small"><b>{pasted.rows.length} number(s)</b>{pasted.repeated ? ` · ${pasted.repeated} repeated` : ''}{pasted.bad.length ? <span className="text-bad"> · {pasted.bad.length} line(s) without a valid number, e.g. “{pasted.bad[0]}”</span> : ''}</p>
        </>
      ) : (
        <>
          {!!opts.lists?.length && <Field label="List or segment" className="mb-3"><Select value={filter.listId} onChange={(e) => set({ listId: e.target.value })} options={[['', 'Any'], ...opts.lists.map((l) => [l.value, l.label] as [string, string])]} /></Field>}
          <Pick label="Stage" options={opts.stages.filter((s) => source !== 'new' || !s.won)} value={filter.stageIds} onChange={(stageIds) => set({ stageIds })} />
          <Pick label="Status" options={opts.statuses} value={filter.statuses} onChange={(statuses) => set({ statuses })} />
          <Pick label="Source" options={opts.sources} value={filter.sources} onChange={(sources) => set({ sources })} />
          <Pick label="Lead owner" options={[{ value: 'unassigned', label: 'Unassigned' }, ...opts.users]} value={filter.owners} onChange={(owners) => set({ owners })} />
          <Pick label="Last call outcome" options={opts.dispositions} value={filter.dispositions} onChange={(dispositions) => set({ dispositions })} />
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Called before"><Select value={filter.contacted} onChange={(e) => set({ contacted: e.target.value })} options={[['any', 'Any'], ['no', 'Never contacted'], ['yes', 'Contacted before']]} /></Field>
            <Field label="No contact for (days)" hint="Leave empty for any."><Input type="number" min={1} max={730} value={filter.quietDays} onChange={(e) => set({ quietDays: e.target.value })} /></Field>
            {source !== 'new' && <label className="flex items-center gap-2"><input type="checkbox" checked={filter.dueOnly} onChange={(e) => set({ dueOnly: e.target.checked })} /> Only with an unpaid bill</label>}
            {source !== 'new' && opts.billed > 0 && <label className="flex items-center gap-2"><input type="checkbox" checked={value.billed} onChange={(e) => onChange({ ...value, billed: e.target.checked })} /> Also {opts.billed} customer(s) who only have bills (each gets a lead)</label>}
          </div>
          <p className="small mt-3">{err ? <span className="text-bad">{err}</span> : <><b>{count === null ? 'Counting…' : `${count.leads} customer(s)`}</b> <span className="muted">with a mobile number.{count?.refused ? ` ${count.refused} more said no to calls and are left out.` : ''}{count && count.leads > count.max ? ` One campaign takes up to ${count.max}: narrow the list.` : ''}</span></>}</p>
        </>
      )}
    </>
  );
}
