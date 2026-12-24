import { LOYALTY_KINDS, type LoyaltyKind } from '@ubos/shared';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';

export interface PointRow { id: string; kind: LoyaltyKind; points: number; left: number; expiresAt: string | null; valuePaise: number | null; note?: string | null; createdAt: string }
export const pointDay = (d: string) => new Date(d).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
export const points = (n: number) => n.toLocaleString('en-IN');

/** The list of points given and used, for the team and for the customer. */
export function PointsBook({ rows }: { rows: PointRow[] }) {
  return (
    <ul className="m-0 list-none p-0">
      {rows.map((r) => {
        const gone = r.left > 0 && r.expiresAt && new Date(r.expiresAt) <= new Date();
        return (
          <li key={r.id} className="flex items-start justify-between gap-3 border-0 border-b border-solid border-border py-2 text-sm last:border-b-0">
            <span>
              {t(LOYALTY_KINDS[r.kind])}{r.valuePaise ? ` (${inr(r.valuePaise)})` : ''}{r.note ? `: ${r.note}` : ''}
              <span className="block text-xs text-muted-foreground">{pointDay(r.createdAt)}{r.left > 0 && r.expiresAt ? ` · ${gone ? t('{n} expired on {day}', { n: points(r.left), day: pointDay(r.expiresAt) }) : t('{n} left, use by {day}', { n: points(r.left), day: pointDay(r.expiresAt) })}` : ''}</span>
            </span>
            <b className={r.points < 0 ? 'text-destructive' : ''}>{r.points > 0 ? '+' : ''}{points(r.points)}</b>
          </li>
        );
      })}
    </ul>
  );
}
