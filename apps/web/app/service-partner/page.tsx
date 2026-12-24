'use client';

import { useCallback, useEffect, useState } from 'react';
import { PartnerSignIn } from '@/components/setup-partner/PartnerSignIn';
import { WorkList } from '@/components/setup-partner/WorkList';
import { Button, Empty, Message } from '@/components/ui';
import { setupApi, SetupPartnerError, setupToken, type Work } from '@/lib/setup-partner';

interface Mine { name: string; kind: string; orders: Work[] }

/** The setup partner's page (8.7): work UBOS customers ordered from them. */
export default function ServicePartnerPage() {
  const [mine, setMine] = useState<Mine | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const load = useCallback(() => setupApi<Mine>('/orders').then((m) => { setMine(m); setErr(''); })
    .catch((e) => { if (e instanceof SetupPartnerError && e.status === 401) setMine(null); else setErr(e.message); }), []);
  useEffect(() => { if (setupToken.get()) load(); else setMine(null); }, [load]);
  const signOut = async () => { await setupApi('/logout', {}).catch(() => undefined); setupToken.clear(); setMine(null); };
  return (
    <div className="portal-shell">
      <header className="portal-top">
        <div className="portal-brand"><span className="portal-mark" aria-hidden>U</span><div><b>Partner orders</b><div className="small muted">UBOS</div></div></div>
        {mine && <div className="portal-who"><span className="small">{mine.name}</span><Button size="sm" variant="ghost" onClick={signOut}>Sign out</Button></div>}
      </header>
      <main className="portal-main">
        <Message kind="error">{err}</Message>
        {mine === undefined && !err && <Empty>Loading…</Empty>}
        {mine === null && <PartnerSignIn onDone={load} />}
        {mine && <WorkList orders={mine.orders} reload={load} />}
      </main>
    </div>
  );
}
