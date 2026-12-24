'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { isNavLink, navSections, type NavGroup, type NavLink, type NavSoon } from '@ubos/shared';
import { t } from '@/lib/i18n';
import { Icon } from './Icon';

interface Props {
  modules: NavGroup[];
  activeHref?: string;
  /** Numbers shown next to a page, by address. */
  counts?: Record<string, number>;
  onGo: () => void;
}

/** Names a company typed itself (custom modules) stay as typed; everything else follows the screen language. */
const nameOf = (g: NavGroup, label: string) => (g.id === 'custom' ? label : t(label));

/**
 * The side menu: modules, inside each module its sections, inside each section its pages. One module is open at a time,
 * the one of the open page to begin with, so the menu stays short. A module with a single page is a plain link.
 */
export function SideMenu({ modules, activeHref, counts = {}, onGo }: Props) {
  const current = modules.find((g) => g.title && g.items.some((i) => isNavLink(i) && i.href === activeHref))?.id ?? null;
  const [open, setOpen] = useState(current);
  // A page of another module was opened (from search, a link or the back button): show that module.
  useEffect(() => { if (current) setOpen(current); }, [current]);
  // Closing the module above moves everything up: keep the opened one in view, its pages too when they fit.
  const parts = useRef<Record<string, HTMLDivElement | null>>({});
  useEffect(() => {
    const el = open ? parts.current[open] : null;
    el?.scrollIntoView({ block: 'nearest' });
    el?.firstElementChild?.scrollIntoView({ block: 'nearest' });
  }, [open]);

  const page = (g: NavGroup, item: NavLink | NavSoon, inside = false) => {
    const size = inside ? 'min-h-9 py-1.5 text-[14px]' : '';
    if (!isNavLink(item)) return <div key={item.label} className={`nav-item locked ${size}`}><Icon name={item.icon} /> {t(item.label)}<span className="nav-soon">{t('Phase {n}', { n: item.phase })}</span></div>;
    const count = counts[item.href] ?? 0, active = item.href === activeHref;
    return (
      <Link key={item.href} href={item.href} className={`nav-item ${size} ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} onClick={onGo}>
        <Icon name={item.icon} /> {nameOf(g, item.label)}
        {count > 0 && <span className="nav-count" aria-label={t('{n} unread', { n: count })}>{count > 99 ? '99+' : count}</span>}
      </Link>
    );
  };

  return (
    <nav aria-label={t('Menu')} className="flex flex-col gap-0.5">
      {modules.map((g) => {
        if (!g.title) return <div key={g.id} className="mb-2 border-0 border-b border-solid border-(--night-2) pb-2">{g.items.map((i) => page(g, i))}</div>;
        if (g.items.length === 1 && g.id !== 'custom') return page(g, g.items[0]);
        const isOpen = open === g.id, sections = navSections(g.items);
        return (
          <div key={g.id} ref={(el) => { parts.current[g.id] = el; }}>
            <button className={`nav-item w-full cursor-pointer border-0 bg-transparent text-left font-[inherit] ${isOpen || g.id === current ? 'text-white' : ''}`} aria-expanded={isOpen} aria-controls={`menu-${g.id}`} onClick={() => setOpen(isOpen ? null : g.id)}>
              <Icon name={g.icon ?? 'board'} /> <span className={isOpen || g.id === current ? 'font-semibold' : ''}>{t(g.title)}</span>
              <Icon name="chevron" className={`ml-auto size-4! opacity-70 transition-transform ${isOpen ? '' : '-rotate-90'}`} />
            </button>
            {isOpen && (
              <div id={`menu-${g.id}`} className="mb-2 ml-[19px] border-0 border-l border-solid border-(--night-2) pl-2">
                {sections.map((p, n) => (
                  <div key={p.title ?? n} role={p.title ? 'group' : undefined} aria-label={p.title && t(p.title)}>
                    {p.title && sections.length > 1 && <div aria-hidden="true" className="px-2.5 pt-2.5 pb-1 text-xs font-semibold text-[#8fa69c]">{t(p.title)}</div>}
                    {p.items.map((i) => page(g, i, true))}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
