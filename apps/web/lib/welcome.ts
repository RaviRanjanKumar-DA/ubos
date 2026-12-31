import { movedTarget } from '@ubos/shared';
import { api, session } from './api';
import { ADDRESSES } from './addresses';

/**
 * The end of a sign-up or first purchase (/welcome). The page with the password never carries Google's tag; this one
 * does, and tells it only that a trial began or an order was paid (number and amount), never who the person is.
 */
const FLAG = 'ubos.justSignedUp';
type TagWindow = Window & { dataLayer?: unknown[]; ubosTag?: number };

/** From the sign-up page: a full page load, so the welcome page starts with its own scripts. */
export function finishSignup() {
  try { sessionStorage.setItem(FLAG, '1'); } catch { /* not measured */ }
  window.location.assign('/welcome');
}

/** Hands one event to the tag and waits until it is sent, two seconds at most. Without the tag it goes straight on. */
const tell = (event: Record<string, unknown>) => new Promise<void>((done) => {
  const w = window as TagWindow;
  if (!w.ubosTag) return done();
  w.dataLayer = w.dataLayer ?? [];
  w.dataLayer.push({ ...event, eventCallback: () => done(), eventTimeout: 1500 });
  setTimeout(done, 2000);
});

interface PaidOrder { number: string; status: string; totalPaise: number }

/** Counts an order once per browser, and only when the payment has really arrived. */
async function tellPaid(number: string) {
  const key = `ubos.told.${number}`;
  try { if (localStorage.getItem(key)) return; } catch { return; }
  for (let i = 0; i < 4; i++) {
    const o = (await api<PaidOrder[]>('/api/v1/billing/orders', { noWorkspace: true }).catch(() => null))?.find((x) => x.number === number);
    if (o?.status === 'paid') {
      try { localStorage.setItem(key, '1'); } catch { /* counted at most twice */ }
      return tell({ event: 'purchase', ecommerce: { transaction_id: number, value: o.totalPaise / 100, currency: 'INR' } });
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
}

/** The app's page to go on to, with the organization that was just made. */
export const nextPage = (paid: string | null, page = '/app/setup') => {
  const to = paid ? `/app/billing?paid=${encodeURIComponent(paid)}` : page, had = session.get();
  return ADDRESSES.app === ADDRESSES.site ? (had ? to : '/login') : movedTarget(to, had, session.lastOrg(), ADDRESSES, true);
};

export async function measureWelcome(paid: string | null) {
  if (paid) return tellPaid(paid);
  let fresh = false;
  try { fresh = sessionStorage.getItem(FLAG) === '1'; sessionStorage.removeItem(FLAG); } catch { /* not measured */ }
  if (fresh) await tell({ event: 'sign_up', method: 'trial' });
}
