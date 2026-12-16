'use client';

import { Badge, Button, Card, DataTable, Field, Input, Select } from '@/components/ui';

export interface EmailVariant { key: string; subject: string; preheader: string | null; blocks: unknown[] | null }
export interface AbSettings { abVariants: EmailVariant[] | null; abTestPct: number; abMetric: 'open' | 'click'; abWaitHours: number }
export interface AbRow { key: string; n: number; x: number; rate: number; opened: number; clicked: number }
export interface AbReport { winner: string | null; confidence: number; results: { key: string; n: number; x: number; rate: number }[]; rows: AbRow[]; held: number }

const NEXT_KEYS = ['B', 'C', 'D'];

/**
 * A/B test settings of a draft campaign: up to three more versions (own subject and preview text, the same email or
 * its own copy), share of the audience in the test, what decides the winner and how long to wait.
 */
export function EmailAbEditor({ value, onChange, subject, preheader, blocks, editing, onEdit }: {
  value: AbSettings; onChange: (v: AbSettings) => void; subject: string; preheader: string | null; blocks: unknown[];
  editing: string; onEdit: (key: string) => void;
}) {
  const v = value.abVariants ?? [];
  const set = (i: number, patch: Partial<EmailVariant>) => onChange({ ...value, abVariants: v.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const add = () => onChange({ ...value, abVariants: [...v, { key: NEXT_KEYS[v.length], subject, preheader, blocks: null }] });
  const remove = () => { onChange({ ...value, abVariants: v.length > 1 ? v.slice(0, -1) : null }); onEdit('A'); };
  if (!v.length) return (
    <Card title="A/B test">
      <p className="small muted mt-0">Try a second subject line or email on a small part of the audience first. The better one then goes to everyone else.</p>
      <Button variant="outline" size="sm" onClick={add}>Add version B</Button>
    </Card>
  );
  return (
    <Card title="A/B test" actions={<>{v.length < 3 && <Button size="sm" variant="ghost" onClick={add}>+ Version {NEXT_KEYS[v.length]}</Button>}<Button size="sm" variant="ghost" onClick={remove}>Remove {v[v.length - 1].key}</Button></>}>
      <p className="small muted mt-0">Version A is the email above. Choose a version to edit its email below.</p>
      <div className="chips mb-3">{['A', ...v.map((x) => x.key)].map((k) => <button key={k} type="button" className={`chip ${editing === k ? 'on' : ''}`} onClick={() => onEdit(k)}>Version {k}</button>)}</div>
      {v.map((x, i) => (
        <div key={x.key} className="mb-3 grid gap-2 rounded-lg border border-line p-3">
          <b className="small">Version {x.key}</b>
          <Field label="Subject"><Input value={x.subject} maxLength={200} onChange={(e) => set(i, { subject: e.target.value })} /></Field>
          <Field label="Preview text"><Input value={x.preheader ?? ''} maxLength={200} onChange={(e) => set(i, { preheader: e.target.value || null })} /></Field>
          <label className="row small"><input type="checkbox" checked={x.blocks !== null} onChange={(e) => { set(i, { blocks: e.target.checked ? JSON.parse(JSON.stringify(blocks)) : null }); if (e.target.checked) onEdit(x.key); }} /> Its own email (otherwise the same email as A)</label>
        </div>
      ))}
      <div className="grid gap-2 md:grid-cols-3">
        <Field label={`In the test: ${value.abTestPct}%`} hint={value.abTestPct >= 100 ? 'Everyone is split; no winner send.' : `${100 - value.abTestPct}% get the winner later.`}>
          <input type="range" min={10} max={100} step={5} value={value.abTestPct} aria-label="Share of the audience in the test" onChange={(e) => onChange({ ...value, abTestPct: Number(e.target.value) })} />
        </Field>
        <Field label="Winner by"><Select value={value.abMetric} onChange={(e) => onChange({ ...value, abMetric: e.target.value as 'open' | 'click' })} options={[['open', 'Most opens'], ['click', 'Most clicks']]} /></Field>
        <Field label="Wait before choosing"><Select value={String(value.abWaitHours)} onChange={(e) => onChange({ ...value, abWaitHours: Number(e.target.value) })} options={[1, 2, 4, 8, 12, 24, 48, 72].map((h) => [String(h), `${h} hour${h > 1 ? 's' : ''}`])} /></Field>
      </div>
      {(subject === v[0]?.subject && v[0]?.blocks === null) && <p className="small" style={{ color: 'var(--warn)' }}>Version B is the same as A. Change its subject or give it its own email.</p>}
    </Card>
  );
}

/** Results of a sent A/B test, with "send this one" buttons while it is still running. */
export function EmailAbResults({ ab, metric, status, winner, decidedBy, decideAt, onPick, busy }: {
  ab: AbReport; metric: string; status: string | null; winner: string | null; decidedBy: string | null; decideAt: string | null; onPick: (k: string) => void; busy: boolean;
}) {
  const leader = ab.results.some((r) => r.x > 0) ? ab.winner : null;
  const when = decideAt ? new Date(decideAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <Card title="A/B test">
      <p className="small muted mt-0">
        {status === 'testing' ? <>Testing. The version with the most {metric === 'click' ? 'clicks' : 'opens'} goes to the other {ab.held} people at {when}, or pick one now.</>
          : winner ? <>Winner: <b>version {winner}</b> ({decidedBy === 'auto' ? 'chosen automatically' : decidedBy === 'stopped' ? 'campaign stopped' : 'picked by hand'}).</> : null}
        {' '}Confidence that the leader is really better: <b>{ab.confidence}%</b>{ab.confidence < 90 ? ' (not sure yet; more people make it surer)' : ''}.
      </p>
      <DataTable rows={ab.rows} rowKey={(r) => r.key} columns={[
        { key: 'k', label: 'Version', render: (r) => <>{r.key} {(winner ?? leader) === r.key && <Badge tone="ok">{winner ? 'Winner' : 'Leading'}</Badge>}</> },
        { key: 'n', label: 'Sent', align: 'right', render: (r) => r.n },
        { key: 'o', label: 'Opened', align: 'right', render: (r) => `${r.opened} (${r.n ? Math.round((r.opened / r.n) * 1000) / 10 : 0}%)` },
        { key: 'c', label: 'Clicked', align: 'right', render: (r) => `${r.clicked} (${r.n ? Math.round((r.clicked / r.n) * 1000) / 10 : 0}%)` },
        { key: 'a', label: '', render: (r) => (status === 'testing' ? <Button size="sm" variant="outline" disabled={busy} onClick={() => onPick(r.key)}>Send {r.key} to the rest</Button> : null) },
      ]} />
    </Card>
  );
}
