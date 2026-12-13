import Link from 'next/link';
import { inr } from '@/lib/money';
import type { Statement } from '@/lib/incentives';

/** The deals or payments behind a statement. */
export function StatementItems({ s }: { s: Statement }) {
  if (!s.items.length) return <p className="small muted">No deals in this month.</p>;
  return (
    <ul className="m-0 list-none p-0 text-sm">
      {s.items.map((i, n) => <li key={n} className="flex justify-between border-b border-line py-1"><Link href={`/app/leads/${i.leadId}`}>{i.name}</Link><span className="muted">{new Date(i.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}{i.valuePaise ? ` · ${inr(i.valuePaise)}` : ''}</span></li>)}
    </ul>
  );
}
