'use client';

import { useEffect, useState } from 'react';
import { pointDay, points, PointsBook, type PointRow } from '@/components/loyalty/PointsBook';
import { t } from '@/lib/i18n';
import { inr } from '@/lib/money';
import { portalApi } from '@/lib/portal';

interface Mine { earnPer100: number; valuePaise: number; minRedeem: number; balance: number; expiring: number; expiringAt: string | null; entries: PointRow[] }

/** The customer's own loyalty points, above the invoices. Shows nothing when the business does not use points. */
export function PortalPoints({ org }: { org: string }) {
  const [d, setD] = useState<Mine | null>(null);
  useEffect(() => { portalApi<{ points: Mine | null }>(org, '/points').then((r) => setD(r.points)).catch(() => undefined); }, [org]);
  if (!d) return null;
  return (
    <details className="mb-4 rounded-lg border border-solid border-border p-3">
      <summary className="cursor-pointer"><b>{t('{n} loyalty points', { n: points(d.balance) })}</b> <span className="text-sm text-muted-foreground">{t('worth {worth}', { worth: inr(Math.max(0, d.balance) * d.valuePaise, 2) })}</span></summary>
      <p className="m-0 my-2 text-sm text-muted-foreground">
        {t('You get {n} points for every ₹100 you pay. Ask us to use them on your next invoice, from {min} points.', { n: d.earnPer100, min: d.minRedeem })}
        {d.expiring && d.expiringAt ? ` ${t('{n} expire soon, the first on {day}', { n: points(d.expiring), day: pointDay(d.expiringAt) })}.` : ''}
      </p>
      <PointsBook rows={d.entries} />
    </details>
  );
}
