'use client';

import { useState } from 'react';
import { TRAINING } from '@ubos/shared';
import { Button, Card, Input, Message, Select } from '@/components/ui';
import { askConfirm } from '@/components/Dialogs';
import { api } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { TRAINING_API, type Group, type Run, type TrainingData } from './types';

/** Groups that get the course by themselves, also people who join later. */
export function Groups({ d, run }: { d: TrainingData; run: Run }) {
  const [rows, setRows] = useState<Group[]>(d.rules), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const set = (i: number, v: Partial<Group>) => setRows(rows.map((r, n) => (n === i ? { ...r, ...v } : r)));
  const lists = { everyone: [], team: d.teams, role: d.roles };
  const added = rows.filter((r) => !d.rules.some((o) => o.kind === r.kind && o.refId === r.refId));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const n = await Promise.all(added.map((r) => api<{ people: number }>(`${TRAINING_API}/group?kind=${r.kind}${r.refId ? `&refId=${r.refId}` : ''}`)));
      if (!added.length || (await askConfirm(t('People in the new groups: {n}. Whoever does not have the course yet gets it now and is told.', { n: n.reduce((a, x) => a + x.people, 0) }), t('Give the course')))) await run(() => api(`${TRAINING_API}/${d.id}/groups`, { method: 'PUT', body: { rules: rows } }), t('Saved.'));
    } catch (x) { setErr(errorText(x)); }
    setBusy(false);
  };
  return (
    <Card title={t('Give it by itself')}>
      <p className="m-0 mb-3 text-sm text-muted-foreground">{t('People in these groups get the course by themselves, also those who join later. If you remove a group, whoever has the course keeps it.')}</p>
      <Message kind="error">{err}</Message>
      <form onSubmit={save} className="flex flex-col gap-3">
        {rows.map((r, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Select aria-label={t('Group')} className="w-auto" value={r.kind} onChange={(e) => { const kind = e.target.value as Group['kind']; set(i, { kind, refId: lists[kind][0]?.id ?? null }); }} options={[['everyone', t('Everyone in the company')], ...(d.teams.length ? [['team', t('A team')] as [string, string]] : []), ['role', t('A role')]]} />
            {r.kind !== 'everyone' && <Select aria-label={r.kind === 'team' ? t('Team') : t('Role')} className="w-auto max-w-full" value={r.refId ?? ''} onChange={(e) => set(i, { refId: e.target.value })} options={lists[r.kind].map((x) => [x.id, x.name])} />}
            <label className="flex items-center gap-2 text-sm">{t('Days to finish')}<Input type="number" className="w-20" min={1} max={TRAINING.maxDays} placeholder="—" value={r.days ?? ''} onChange={(e) => set(i, { days: e.target.value ? Number(e.target.value) : null })} /></label>
            <Button size="sm" variant="ghost" aria-label={t('Remove this group')} onClick={() => setRows(rows.filter((_, n) => n !== i))}>{t('Remove')}</Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={rows.length >= TRAINING.rules} onClick={() => setRows([...rows, { kind: 'everyone', refId: null, days: 7 }])}>{t('Add a group')}</Button>
          <Button type="submit" disabled={busy || JSON.stringify(rows) === JSON.stringify(d.rules)}>{t('Save')}</Button>
        </div>
      </form>
    </Card>
  );
}
