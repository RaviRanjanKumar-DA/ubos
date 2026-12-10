'use client';

import { useState } from 'react';

export const EC_STATUS: Record<string, [string, string]> = { draft: ['Draft', 'grey'], scheduled: ['Scheduled', 'warn'], sending: ['Sending', 'warn'], sent: ['Sent', 'ok'], cancelled: ['Stopped', 'grey'] };

/**
 * A vertical list of blocks you can drag to reorder (or move with the arrow buttons, which also work on phones and
 * with a keyboard). `render` draws the editor for one block.
 */
export function BlockList<T>({ blocks, onChange, render, label }: { blocks: T[]; onChange: (b: T[]) => void; render: (b: T, set: (next: T) => void) => React.ReactNode; label: (b: T) => string }) {
  const [drag, setDrag] = useState<number | null>(null);
  const move = (from: number, to: number) => {
    if (to < 0 || to >= blocks.length || from === to) return;
    const next = [...blocks];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    onChange(next);
  };
  return (
    <ol className="bl-list">
      {blocks.map((b, i) => (
        <li key={i} className={`bl-item ${drag === i ? 'dragging' : ''}`} draggable onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)}
          onDragOver={(e) => { e.preventDefault(); }} onDrop={() => { if (drag !== null) move(drag, i); setDrag(null); }}>
          <div className="bl-head">
            <span className="bl-grip" aria-hidden>⋮⋮</span>
            <b className="small">{label(b)}</b>
            <span style={{ flex: 1 }} />
            <button type="button" className="btn sm ghost" aria-label={`Move ${label(b)} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>↑</button>
            <button type="button" className="btn sm ghost" aria-label={`Move ${label(b)} down`} disabled={i === blocks.length - 1} onClick={() => move(i, i + 1)}>↓</button>
            <button type="button" className="btn sm ghost" aria-label={`Remove ${label(b)}`} onClick={() => onChange(blocks.filter((_, j) => j !== i))}>✕</button>
          </div>
          {render(b, (next) => onChange(blocks.map((x, j) => (j === i ? next : x))))}
        </li>
      ))}
    </ol>
  );
}
