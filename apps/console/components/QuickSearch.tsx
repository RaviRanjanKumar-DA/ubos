'use client';

import { useState } from 'react';
import { Icon } from '@ubos/ui/Icon';
import { useAccess } from './Access';
import { jumpHits } from '../lib/nav';
import { openPage } from '../lib/route';

/** Ctrl+K: jump to any page, settings tab or organization. */
export function QuickSearch({ orgs, onClose }: { orgs: { id: string; name: string; slug: string }[]; onClose: () => void }) {
  const [text, setText] = useState('');
  const [cursor, setCursor] = useState(0);
  const hits = jumpHits(text, orgs, useAccess());
  const at = Math.min(cursor, Math.max(hits.length - 1, 0));
  const go = (i: number) => { if (hits[i]) { openPage(hits[i].href); onClose(); } };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor((at + 1) % Math.max(hits.length, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor((at - 1 + hits.length) % Math.max(hits.length, 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); go(at); }
  };
  return (
    <div className="search-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="search-box" role="dialog" aria-modal="true" aria-label="Search" onKeyDown={onKey}>
        <div className="search-field">
          <Icon name="search" />
          <input autoFocus value={text} onChange={(e) => { setText(e.target.value); setCursor(0); }} placeholder="Search organizations, pages or settings" aria-label="Search organizations, pages or settings" />
          <kbd>Esc</kbd>
        </div>
        <div className="search-list">
          {!hits.length && <div className="search-none">Nothing found for &quot;{text.trim()}&quot;.</div>}
          {hits.map((h, i) => (
            <div key={h.href}>
              {(i === 0 || hits[i - 1].group !== h.group) && <div className="search-group">{h.group}</div>}
              <button className={`search-item ${i === at ? 'on' : ''}`} onMouseMove={() => { if (i !== at) setCursor(i); }} onClick={() => go(i)}>
                <Icon name={h.icon} /> {h.label}{h.note && <small>{h.note}</small>}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
