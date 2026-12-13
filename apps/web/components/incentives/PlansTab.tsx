'use client';

import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, DataTable, Message } from '@/components/ui';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { inr } from '@/lib/money';
import { metricLabel, type PlanRow } from '@/lib/incentives';
import { PlanEditor } from './PlanEditor';

type Options = Parameters<typeof PlanEditor>[0]['options'];

export function PlansTab({ meId, version }: { meId: string; version: number }) {
  const [rows, setRows] = useState<PlanRow[] | null>(null);
  const [options, setOptions] = useState<Options | null>(null);
  const [edit, setEdit] = useState<PlanRow | 'new' | null>(null);
  const [archived, setArchived] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => { api<PlanRow[]>(`/api/v1/incentives/plans${archived ? '?archived=1' : ''}`).then(setRows).catch((e) => setErr(errorText(e))); }, [archived]);
  useEffect(load, [load, version]);
  useEffect(() => { api<Options>('/api/v1/incentives/options').then(setOptions).catch((e) => setErr(errorText(e))); }, []);
  const toggle = async (p: PlanRow) => { try { await api(`/api/v1/incentives/plans/${p.id}/archive`, { method: 'POST' }); load(); } catch (e) { setErr(errorText(e)); } };
  const ws = (id: string | null) => (id ? options?.workspaces.find((w) => w.id === id)?.name ?? '—' : 'All');
  return (
    <>
      <Message kind="error">{err}</Message>
      {edit && options && <PlanEditor key={edit === 'new' ? 'new' : edit.id} plan={edit === 'new' ? null : edit} options={options} meId={meId} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
      <Card title={archived ? 'Archived plans' : 'Plans'} actions={<><Button variant="ghost" size="sm" onClick={() => setArchived(!archived)}>{archived ? 'Show active' : 'Show archived'}</Button>{!archived && <Button size="sm" onClick={() => setEdit('new')}>+ New plan</Button>}</>}>
        <DataTable rows={rows} rowKey={(r) => r.id} empty="No plans yet. Make one to pay incentives on won deals or collections." columns={[
          { key: 'n', label: 'Plan', render: (r) => <><b>{r.name}</b><div className="small muted">{metricLabel(r.metric)} · {r.mode === 'step' ? 'each band at its rate' : 'highest slab on all'}</div></> },
          { key: 'w', label: 'Business line', render: (r) => ws(r.workspaceId) },
          { key: 's', label: 'Slabs', render: (r) => <span className="flex flex-wrap gap-1">{r.slabs.map((s, i) => <Badge key={i} tone="grey">{s.fromPct}%+{s.rateBp ? ` · ${s.rateBp / 100}%` : ''}{s.perUnitPaise ? ` · ${inr(s.perUnitPaise)}/deal` : ''}{s.bonusPaise ? ` · +${inr(s.bonusPaise)}` : ''}</Badge>)}</span> },
          { key: 'm', label: 'People', align: 'right', render: (r) => r.members.length },
          { key: 'a', label: '', render: (r) => <span className="flex gap-1">{!archived && <Button variant="outline" size="sm" onClick={() => setEdit(r)}>Change</Button>}<Button variant="ghost" size="sm" onClick={() => toggle(r)}>{archived ? 'Restore' : 'Archive'}</Button></span> },
        ]} />
      </Card>
    </>
  );
}
