'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@/components/Icon';
import { api, ApiError } from '@/lib/api';

/** Opens the team's chat about a lead, customer or ticket (only people who can see the record get in). */
export function DiscussButton({ type, id, className = 'btn outline sm' }: { type: 'lead' | 'customer' | 'ticket'; id: string; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <button type="button" className={className} disabled={busy} title={err || 'Talk about this with your team'} onClick={async () => {
      setBusy(true); setErr('');
      try {
        const c = await api<{ id: string }>('/api/v1/chat/record', { method: 'POST', body: { type, id }, noWorkspace: true });
        router.push(`/app/chat?c=${c.id}`);
      } catch (e) { setErr(e instanceof ApiError ? e.message : 'Could not open the chat'); setBusy(false); }
    }}>
      <Icon name="forum" className="ic" /> {err ? 'Chat not available' : 'Team chat'}
    </button>
  );
}
