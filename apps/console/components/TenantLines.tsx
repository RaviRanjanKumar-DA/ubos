'use client';

import { useEffect, useState } from 'react';
import { platformApi } from '@ubos/ui/api';
import { BusinessLinesEditor, type EditableLine, type LineRoomInfo } from '@ubos/ui/BusinessLinesEditor';

interface Lines extends LineRoomInfo { plan: string | null; lines: EditableLine[] }

/** The owner adds, renames, archives and restores one organization's business lines (shown in its top switcher). */
export function TenantLines({ tenantId, onChanged }: { tenantId: string; onChanged?: () => void }) {
  const [d, setD] = useState<Lines | null>(null);
  const [err, setErr] = useState('');
  const base = `/platform/v1/tenants/${tenantId}/workspaces`;
  const load = () => platformApi<Lines>(base).then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, [tenantId]); // eslint-disable-line react-hooks/exhaustive-deps
  const after = async (p: Promise<unknown>) => { await p; await load(); onChanged?.(); };
  return (
    <div className="mt-4">
      <h3 className="mb-1 text-base">Business lines</h3>
      <p className="small muted mt-0">The names this company sees in its business line switcher, e.g. Course or Software. The company&apos;s admins can also change them from their own panel.</p>
      {err && <p className="error">{err}</p>}
      {d && (
        <BusinessLinesEditor
          lines={d.lines}
          room={d}
          canEdit
          onAdd={(name) => after(platformApi(base, { method: 'POST', body: { name } }))}
          onRename={(id, name) => after(platformApi(`${base}/${id}`, { method: 'PATCH', body: { name } }))}
          onArchive={(id, isArchived) => after(platformApi(`${base}/${id}`, { method: 'PATCH', body: { isArchived } }))}
        />
      )}
    </div>
  );
}
