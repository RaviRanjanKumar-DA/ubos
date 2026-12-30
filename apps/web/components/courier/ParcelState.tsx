import { SHIPMENT_NAMES } from '@ubos/shared';
import { Badge } from '@/components/ui';
import { dayText } from '@/lib/business';
import { PARCEL_TONE, type Parcel } from '@/lib/courier';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';

const when = (d: string) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

/** Where a parcel is, in one badge and a line, with its whole way to unfold. */
export function ParcelState({ p }: { p: Parcel }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge tone={PARCEL_TONE[p.status]}>{t(SHIPMENT_NAMES[p.status])}</Badge>
      <div className="text-xs text-muted-foreground">
        {p.status === 'delivered' && p.deliveredAt ? when(p.deliveredAt) : p.expectedOn && ['booked', 'moving', 'out'].includes(p.status) ? t('Expected {day}', { day: dayText(p.expectedOn) }) : null}
        {p.isCod && <div>{t('Collects {amount}', { amount: inr(p.valuePaise, 2) })}</div>}
      </div>
      {p.error && <div className="text-xs text-destructive">{p.error}</div>}
      {p.steps.length > 0 && (
        <details className="text-xs"><summary>{t('Whole way')}</summary>
          <ol className="m-0 mt-1 list-none p-0">{p.steps.map((s, i) => <li key={i} className="py-0.5">{when(s.at)} · {s.text}{s.place && `, ${s.place}`}</li>)}</ol>
        </details>
      )}
    </div>
  );
}
