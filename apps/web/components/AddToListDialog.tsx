'use client';

import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

export interface LeadListRow {
  id: string; name: string; description: string | null; kind: 'static' | 'smart'; workspaceId: string | null; workspace: string | null;
  query: Record<string, string>; isArchived: boolean; count: number | null; owner: string | null; createdAt: string; updatedAt: string;
}

/**
 * Adds the chosen leads — or every lead matching the current filters — to a static list, or to a new list made here.
 * `workspaceId` is the business line selected at the top (a new list belongs to it; with none selected it is org-wide).
 */
export function AddToListDialog({ leadIds, query, count, workspaceId, onClose, onDone }: {
  leadIds?: string[]; query?: Record<string, string>; count: number; workspaceId: string | null; onClose: () => void; onDone: (text: string) => void;
}) {
  const [lists, setLists] = useState<LeadListRow[] | null>(null);
  const [listId, setListId] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ lists: LeadListRow[] }>('/api/v1/lists').then((r) => {
      const ok = r.lists.filter((l) => l.kind === 'static' && !l.isArchived && (!l.workspaceId || !workspaceId || l.workspaceId === workspaceId));
      setLists(ok);
      setListId(ok[0]?.id ?? 'new');
    }).catch(() => { setLists([]); setListId('new'); });
  }, [workspaceId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      let id = listId, listName = lists?.find((l) => l.id === listId)?.name ?? '';
      if (listId === 'new') {
        const l = await api<{ id: string; name: string }>('/api/v1/lists', { method: 'POST', body: { name, kind: 'static', workspaceId } });
        id = l.id; listName = l.name;
      }
      const r = await api<{ added: number; already: number; skipped: number }>(`/api/v1/lists/${id}/add`, { method: 'POST', body: leadIds ? { leadIds } : { query } });
      onDone(`${r.added} lead(s) added to “${listName}”${r.already ? ` · ${r.already} were already in it` : ''}${r.skipped ? ` · ${r.skipped} skipped (outside your access or the list’s business line)` : ''}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed');
      setBusy(false);
    }
  }

  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>Add {count.toLocaleString('en-IN')} lead(s) to a list</h2>
        {query && <p className="small muted" style={{ marginTop: -4 }}>Every lead matching the filters on screen is added (up to 5,000).</p>}
        {error && <div className="error">{error}</div>}
        {!lists ? <div className="muted small">Loading…</div> : (
          <div className="field">
            <label htmlFor="atl-list">List</label>
            <select id="atl-list" className="input" value={listId} onChange={(e) => setListId(e.target.value)}>
              {lists.map((l) => <option key={l.id} value={l.id}>{l.name}{l.workspace ? ` · ${l.workspace}` : !l.workspaceId ? ' · all business lines' : ''}</option>)}
              <option value="new">+ New list…</option>
            </select>
          </div>
        )}
        {listId === 'new' && (
          <div className="field">
            <label htmlFor="atl-name">New list name</label>
            <input id="atl-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Diwali offer — interested" minLength={2} maxLength={80} required autoFocus />
          </div>
        )}
        <div className="row end">
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn" disabled={busy || !lists || (listId === 'new' && name.trim().length < 2)}>{busy ? 'Adding…' : 'Add to list'}</button>
        </div>
      </form>
    </div>
  );
}
