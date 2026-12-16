'use client';

import { useEffect, useState } from 'react';
import { shouldReloadForStaleBuild } from '@ubos/shared';

const KEY = 'ubos.staleReloadAt';

function lastReload(): number | null {
  try { const v = sessionStorage.getItem(KEY); return v === null ? null : Number(v); } catch { return null; }
}

/**
 * Shown when a page crashes. If the crash is only an out-of-date page after a deploy, it reloads once by itself.
 * Never shows the error text (it can hold internal details); the reference code is an opaque hash for support.
 */
export function ErrorScreen({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [reloading, setReloading] = useState(false);

  useEffect(() => {
    const now = Date.now();
    if (shouldReloadForStaleBuild(error, lastReload(), now)) {
      try { sessionStorage.setItem(KEY, String(now)); } catch { /* private mode: still reload once */ }
      setReloading(true);
      window.location.reload();
      return;
    }
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto max-w-md px-5 py-16 text-center">
      <h1 className="mb-2 text-xl font-semibold">{reloading ? 'Updating UBOS…' : 'Something went wrong'}</h1>
      <p className="small muted mb-5">
        {reloading ? 'A newer version is available. Loading it now.' : 'This page could not load. Try again, or reload the page. Your data is safe.'}
      </p>
      {!reloading && (
        <div className="row" style={{ justifyContent: 'center', gap: 8 }}>
          <button type="button" className="btn" onClick={() => reset()}>Try again</button>
          <button type="button" className="btn ghost" onClick={() => window.location.reload()}>Reload page</button>
        </div>
      )}
      {!reloading && error.digest && <p className="small muted mt-5">Reference: {error.digest}</p>}
    </div>
  );
}
