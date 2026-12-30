'use client';

import { istWhen } from '@/lib/ist';

export interface NewsRow { id: string; kind: 'message' | 'bill' | 'ticket' | 'document'; title: string; body: string; at: string; tab: string }

/** Messages from the business, new bills, answers and documents, the newest first (8.35). */
export function PortalNews({ rows, open }: { rows: NewsRow[]; open: (tab: string) => void }) {
  return (
    <ul className="portal-list">
      {rows.map((n) => (
        <li key={n.id}>
          <div className="portal-li-main"><b>{n.title}</b><span className="whitespace-pre-line break-words">{n.body}</span><span className="small muted">{istWhen(n.at)}</span></div>
          {n.kind !== 'message' && <div className="portal-li-act"><button className="btn sm outline" onClick={() => open(n.tab)}>Open</button></div>}
        </li>
      ))}
    </ul>
  );
}
