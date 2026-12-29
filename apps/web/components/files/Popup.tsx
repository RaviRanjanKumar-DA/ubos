'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import { t } from '@/lib/i18n';

/** A window over the page. Escape or a click outside closes it; the focus goes in, and back afterwards. */
export function Popup({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [from] = useState(() => (typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)));
  // A field that asked for the focus itself (autoFocus) keeps it.
  useEffect(() => { if (!box.current?.contains(document.activeElement)) box.current?.focus(); return () => from?.focus?.(); }, [from]);
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`modal outline-none${wide ? ' modal-wide' : ''}`} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
        <div className="mb-3 flex items-start justify-between gap-3"><h2 className="m-0 min-w-0 break-words">{title}</h2><Button size="sm" variant="ghost" onClick={onClose}>{t('Close')}</Button></div>
        {children}
      </div>
    </div>
  );
}
