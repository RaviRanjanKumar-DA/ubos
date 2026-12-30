'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Tab } from '../lib/nav';

/** Tabs that are links, so each one has its own address. `flags`: a small note on a tab, e.g. "To fill". */
export function LinkTabs({ tabs, active, href, label, flags = {} }: { tabs: readonly Tab[]; active: string; href: (tab: string) => string; label: string; flags?: Record<string, string | undefined> }) {
  const current = useRef<HTMLAnchorElement>(null);
  useEffect(() => { current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [active]);
  return (
    <nav aria-label={label} className="mb-5 flex gap-1 overflow-x-auto border-0 border-b border-solid border-line">
      {tabs.map(([k, l]) => (
        <a key={k} ref={k === active ? current : undefined} href={href(k)} aria-current={k === active ? 'page' : undefined}
          className={`flex min-h-11 flex-none items-center gap-2 whitespace-nowrap border-0 border-b-2 border-solid px-3 text-sm font-semibold ${k === active ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}>
          {l}{flags[k] && <span className="rounded-full bg-warn-bg px-2 py-0.5 text-xs text-warn">{flags[k]}</span>}
        </a>
      ))}
    </nav>
  );
}

/** Shows one panel; panels already opened stay in the page (hidden), so typing is not lost when you look at another tab. */
export function TabPanels({ active, panels }: { active: string; panels: Record<string, () => ReactNode> }) {
  const [opened, setOpened] = useState<string[]>([active]);
  if (!opened.includes(active)) setOpened([...opened, active]);
  return <>{Object.keys(panels).filter((k) => k === active || opened.includes(k)).map((k) => <div key={k} hidden={k !== active}>{panels[k]()}</div>)}</>;
}

/** One part of a form: what it is on the left, its fields on the right (stacked on a phone). */
export function FormPart({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="grid gap-x-8 gap-y-3 border-0 border-t border-solid border-line pb-3 pt-5 first:border-t-0 first:pt-0 lg:grid-cols-[230px_minmax(0,1fr)]">
      <div><h3 className="m-0 text-sm font-semibold">{title}</h3>{note && <p className="small muted mb-0 mt-1">{note}</p>}</div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

/** A titled part of a page, with an optional link to where the details are. */
export function Section({ title, note, link, children }: { title: string; note?: ReactNode; link?: { href: string; label: string }; children: ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div><h2 className="m-0">{title}</h2>{note && <div className="small muted">{note}</div>}</div>
        {link && <a className="text-sm font-semibold" href={link.href}>{link.label}</a>}
      </div>
      {children}
    </section>
  );
}

/** A window over the page. Esc or a click outside closes it; typing inside is never lost to a click on its own edge. */
export function Modal({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={{ maxWidth: wide ? 780 : 480 }} role="dialog" aria-modal="true" aria-label={title}>
        <h2 className="mt-0">{title}</h2>
        {children}
      </div>
    </div>
  );
}
