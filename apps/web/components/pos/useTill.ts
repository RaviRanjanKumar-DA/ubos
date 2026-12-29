'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { buyerGap, counterNumber, gstByRate, offPct, settle, takeOffline, type OfflineSeries } from '@ubos/shared';
import { ApiError, session } from '@/lib/api';
import { errorText } from '@/lib/download';
import { t } from '@/lib/i18n';
import { inTime, noAnswer, POS, priced, send, type Buyer, type Cart, type Paid, type Receipt, type SaleBody, type StartData } from '@/lib/pos';
import { deviceKey, dropUnsent, keepSale, loadTill, loadUnsent, putUnsent, saveTill, type SavedTill, type Unsent } from '@/lib/pos-store';

export type Stage = 'starting' | 'signin' | 'pick' | 'open' | 'elsewhere' | 'till' | 'offline-closed';
const newest = (a: OfflineSeries | undefined, b: OfflineSeries): OfflineSeries => (a && (a.fy > b.fy || (a.fy === b.fy && a.next > b.next)) ? a : b);

/**
 * The counter's head: what it knows, whether it has internet, and the bills that still have to be sent. Selling never
 * waits for the internet: without an answer the bill gets a number of the counter's own series and is sent later.
 */
export function useTill(counterId: string | null) {
  const [till, setTill] = useState<SavedTill | null>(null), [stage, setStage] = useState<Stage>('starting'), [online, setOnline] = useState(true), [unsent, setUnsent] = useState<Unsent[]>([]), [signIn, setSignIn] = useState(false), [error, setError] = useState('');
  const now = useRef<SavedTill | null>(null), sending = useRef(false), device = useRef('');
  const put = useCallback((s: SavedTill | null) => { now.current = s; setTill(s); }, []);
  const look = useCallback(async () => { const s = session.get(); const all = (await loadUnsent()).filter((u) => u.tenant === s?.tenant); setUnsent(all); return all; }, []);

  /** Asks the server for products, prices, stock and the shift. */
  const refresh = useCallback(async () => {
    const s = session.get(), saved = now.current, id = counterId ?? saved?.data.counter.id;
    if (!s) return setStage('signin');
    const workspaceId = saved && saved.data.counter.id === id ? saved.workspaceId : s.workspaceId;
    if (!id || !workspaceId) return setStage('pick');
    try {
      const data = await inTime(send<StartData>(`${POS}/counters/${id}/start`, { device: device.current }, 'POST', workspaceId), 12);
      const same = saved?.data.counter.id === id ? saved.series : undefined;
      const next: SavedTill = { tenant: s.tenant, workspaceId, data, series: newest(same, data.series), savedAt: new Date().toISOString() };
      await saveTill(next).catch(() => {});
      put(next); setOnline(true); setSignIn(false); setError('');
      setStage(!data.shift ? 'open' : data.shift.mine ? 'till' : 'elsewhere');
    } catch (e) {
      if (!noAnswer(e)) {
        const code = (e as ApiError).status;
        if (code === 401) setSignIn(true); else setError(errorText(e));
        if (!saved || saved.data.counter.id !== id) return setStage(code === 401 ? 'signin' : 'pick');
      } else setOnline(false);
      if (saved && saved.data.counter.id === id && saved.tenant === s.tenant) setStage(saved.data.shift?.mine ? 'till' : 'offline-closed'); else setStage('offline-closed');
    }
  }, [counterId, put]);

  /** Sends what waited, oldest first. A bill that is refused stays here and says why; the others go on. */
  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    let sent = 0;
    try {
      for (const u of await look()) {
        try { await inTime(send(`${POS}/sales`, u.body, 'POST', u.workspaceId), 25); await dropUnsent(u.clientId); sent++; }
        catch (e) {
          if (noAnswer(e) || (e as ApiError).status === 429) { setOnline(false); break; }
          if ((e as ApiError).status === 401) { setSignIn(true); break; }
          await putUnsent({ ...u, error: errorText(e) });
        }
      }
    } finally { sending.current = false; }
    await look();
    if (sent) await refresh();
  }, [look, refresh]);

  useEffect(() => {
    device.current = deviceKey();
    let live = true;
    (async () => {
      const s = session.get(), saved = await loadTill().catch(() => undefined);
      if (!live) return;
      if (saved && saved.tenant === s?.tenant) now.current = saved;
      await refresh(); await look(); await flush();
      if (live) setTill(now.current);
    })();
    const back = () => { refresh().then(flush); }, away = () => setOnline(false);
    window.addEventListener('online', back); window.addEventListener('offline', away);
    return () => { live = false; window.removeEventListener('online', back); window.removeEventListener('offline', away); };
  }, [refresh, flush, look]);
  // While something waits or the line is down, look again every half minute; otherwise prices and stock every five.
  const waiting = unsent.some((u) => !u.error) || !online;
  useEffect(() => { const id = setInterval(() => { refresh().then(flush); }, waiting ? 30_000 : 300_000); return () => clearInterval(id); }, [waiting, refresh, flush]);

  /** Makes the bill. Throws a text for the cashier when it cannot be. */
  const sell = useCallback(async (cart: Cart, given: Paid[], buyer: Buyer | null, known: string | null): Promise<Receipt> => {
    const s = now.current!, { data } = s, shift = data.shift!, c = data.counter, { lines, registered, bill } = priced(cart, data);
    const money = settle(bill.totalPaise, given);
    if (!lines.length || bill.totalPaise <= 0) throw new Error(t('There is nothing to pay on this bill'));
    if (!money) throw new Error(t('That is more than the bill'));
    if (offPct(bill.shelfPaise, bill.offPaise) > c.maxDiscountPct && !data.canManage) throw new Error(t('At most {n}% discount can be given at this counter', { n: c.maxDiscountPct }));
    if (money.duePaise && !c.allowCredit) throw new Error(t('Still to pay: the whole amount has to be paid at this counter'));
    if (money.duePaise && !buyer?.mobile) throw new Error(t('To pay later, the customer’s mobile number is needed'));
    const gap = buyerGap({ registered, name: buyer?.name || known || '', address: buyer?.address || null, gstin: buyer?.gstin || null, taxablePaise: bill.taxablePaise });
    if (gap) throw new Error(t(gap));
    const at = new Date(), body: SaleBody = {
      clientId: crypto.randomUUID(), shiftId: shift.id, device: device.current, soldAt: at.toISOString(), offline: null, billOffPaise: cart.billOffPaise, totalPaise: bill.totalPaise, given, buyer,
      lines: lines.map((l) => ({ packageId: l.packageId, name: l.name, qty: l.qty, unitPaise: l.unitPaise, offPaise: l.offPaise, gstBp: l.gstBp, serials: l.serials })),
    };
    const receipt = (number: string, id: string | null): Receipt => ({
      id, number, soldAt: at.toISOString(), seller: data.seller!, counter: { name: c.name, paper: c.paper, footer: c.footer }, cashier: data.cashier,
      customer: buyer && (buyer.name || known || buyer.mobile || buyer.gstin) ? { name: buyer.name || known || '', mobile: buyer.mobile || null, gstin: buyer.gstin || null, address: buyer.address || null } : null,
      lines: lines.map((l) => ({ id: l.key, name: l.name, qty: l.qty, returnedQty: 0, unitPaise: l.unitPaise, offPaise: l.offPaise, serials: l.serials, serial: l.product?.lotKind === 'serial', hsnSac: l.product?.hsnSac ?? null })),
      shelfPaise: bill.shelfPaise, offPaise: bill.offPaise, byRate: gstByRate(lines, bill.lines), roundOffPaise: bill.roundOffPaise, totalPaise: bill.totalPaise, paid: money.paid, changePaise: money.changePaise, duePaise: money.duePaise, returns: [], flags: [], flagNote: null, checked: false, invoiceId: null,
    });
    // Goods that left are not offered again, even before the server says so.
    const less: StartData = { ...data, products: data.products.map((p) => { const n = lines.filter((l) => l.packageId === p.id).reduce((a, l) => a + l.qty, 0); return n && p.left !== null ? { ...p, left: p.left - n } : p; }) };
    if (navigator.onLine) {
      try {
        const r = await inTime(send<{ id: string; number: string }>(`${POS}/sales`, body, 'POST', s.workspaceId), 12);
        setOnline(true); put({ ...now.current!, data: less }); saveTill(now.current!).catch(() => {});
        return receipt(r.number, r.id);
      } catch (e) {
        if (!noAnswer(e) && (e as ApiError).status !== 401 && (e as ApiError).status !== 429) { if ((e as ApiError).code === 'PRICE_CHANGED' || (e as ApiError).code === 'INSUFFICIENT_STOCK') await refresh(); throw e; }
        if (e instanceof ApiError && e.status === 401) setSignIn(true); else setOnline(false);
      }
    }
    const num = takeOffline(now.current!.series, at), kept: SavedTill = { ...now.current!, data: less, series: num.after }, r = receipt(counterNumber(c.code, num.fy, num.n), null);
    const u: Unsent = { clientId: body.clientId, tenant: s.tenant, workspaceId: s.workspaceId, body: { ...body, offline: { fy: num.fy, n: num.n } }, receipt: r, error: null };
    try { await keepSale(u, kept); } catch { throw new Error(t('This device could not save the bill. Please free some space and try again.')); }
    put(kept); await look();
    return r;
  }, [put, look, refresh]);

  const forget = useCallback(async (u: Unsent) => { await dropUnsent(u.clientId); await look(); }, [look]);
  const again = useCallback(async () => { for (const u of await loadUnsent()) if (u.error) await putUnsent({ ...u, error: null }); await flush(); }, [flush]);
  return { till, data: till?.data ?? null, stage, online, unsent, signIn, error, device: device.current, refresh, flush, sell, forget, again };
}
export type Till = ReturnType<typeof useTill>;
