'use client';

import { useState } from 'react';
import { SHIPMENT_ENDED } from '@ubos/shared';
import { askConfirm } from '@/components/Dialogs';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { courierSend, SHIPMENTS, type Parcel } from '@/lib/courier';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';

/** Label, pickup, fresh status and cancel of one booked parcel. */
export function ParcelActions({ p, canSend, onDone }: { p: Parcel; canSend: boolean; onDone: (m: { kind: 'notice' | 'error'; text: string }) => void }) {
  const [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<unknown>, ok: string) => { setBusy(true); try { await job(); onDone({ kind: 'notice', text: ok }); } catch (x) { onDone({ kind: 'error', text: errorText(x) }); } finally { setBusy(false); } };
  // The tab is opened with the click itself, otherwise browsers block it.
  const label = () => run(async () => { const tab = window.open('', '_blank'); if (tab) tab.opener = null; try { const { url } = await api<{ url: string }>(`${SHIPMENTS}/${p.id}/label`); if (tab) tab.location.href = url; else window.location.href = url; } catch (x) { tab?.close(); throw x; } }, t('The label opened in a new tab.'));
  const cancel = async () => { if (await askConfirm(t('Cancel this courier booking? The charge goes back to your Shiprocket wallet.'))) await run(() => courierSend(`/${p.id}/cancel`), t('Booking cancelled.')); };
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {p.awb && !SHIPMENT_ENDED.includes(p.status) && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => courierSend(`/${p.id}/refresh`), t('Status is up to date.'))}>{t('Check now')}</Button>}
      {canSend && p.status === 'booked' && <Button size="sm" disabled={busy} onClick={() => void label()}>{t('Label')}</Button>}
      {canSend && p.status === 'booked' && !p.pickupAsked && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => courierSend(`/${p.id}/pickup`), t('Pickup asked for.'))}>{t('Ask for pickup')}</Button>}
      {canSend && (p.status === 'booked' || p.status === 'new') && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void cancel()}>{t('Cancel booking')}</Button>}
    </div>
  );
}
