'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '@ubos/ui/Icon';
import { LogoMark } from '@ubos/ui/Logo';
import { PAGES, openGroups, pageHref, type PageId, type Route } from '../lib/nav';
import { webPath } from '../lib/paths';
import { useAccess } from './Access';
import { QuickSearch } from './QuickSearch';

interface Props {
  route: Route; name: string; roleName: string; orgs: { id: string; name: string; slug: string }[];
  /** Things waiting, shown as a number next to a menu item. */
  counts: Partial<Record<PageId, number>>;
  onSignOut: () => void; children: ReactNode;
}

/** The console's frame: side menu by kind of work, quick search and the owner's own menu. */
export function ConsoleShell({ route, name, roleName, orgs, counts, onSignOut, children }: Props) {
  const groups = openGroups(useAccess());
  const [drawer, setDrawer] = useState(false);
  const [searching, setSearching] = useState(false);
  const [menu, setMenu] = useState(false);
  useEffect(() => { setDrawer(false); setMenu(false); window.scrollTo(0, 0); }, [route.page, route.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearching(true); }
      if (e.key === 'Escape') { setMenu(false); setDrawer(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="shell">
      <aside className={`sidebar ${drawer ? 'open' : ''}`}>
        <div className="brand"><LogoMark size={32} className="logo" /> Platform Console</div>
        <nav aria-label="Platform Console">
          {groups.map((g) => (
            <div key={g.title}>
              <div className="nav-section cursor-default">{g.title}</div>
              {g.pages.map((p) => (
                <a key={p} href={pageHref(p)} className={`nav-item ${route.page === p ? 'active' : ''}`} aria-current={route.page === p ? 'page' : undefined} onClick={() => setDrawer(false)}>
                  <Icon name={PAGES[p].icon} />{PAGES[p].label}
                  {!!counts[p] && <span className="nav-count" title={`${counts[p]} waiting`}>{counts[p]}</span>}
                </a>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <div className="drawer-shade" onClick={() => setDrawer(false)} />
      <div className="main">
        <header className="topbar">
          <button className="btn ghost sm min-[861px]:hidden" aria-label="Open menu" onClick={() => setDrawer(true)}><Icon name="menu" /></button>
          <button className="search-btn" onClick={() => setSearching(true)} aria-label="Search"><Icon name="search" /><span>Search pages and customers</span><kbd>Ctrl K</kbd></button>
          <div className="spacer" />
          <div className="user-wrap">
            <button className="avatar" aria-label="Your account" aria-expanded={menu} onClick={() => setMenu(!menu)}>{(name || '?').slice(0, 1).toUpperCase()}</button>
            {menu && (
              <>
                <div className="pop-shade" onClick={() => setMenu(false)} />
                <div className="user-menu">
                  <div className="user-who"><b>{name}</b><div className="small muted">{roleName}</div></div>
                  <a className="user-link" href={pageHref('profile')} onClick={() => setMenu(false)}><Icon name="hr" />My profile</a>
                  <a className="user-link" href={pageHref('profile', 'security')} onClick={() => setMenu(false)}><Icon name="lock" />Password &amp; 2FA</a>
                  <a className="user-link" href={webPath('/')} target="_blank" rel="noreferrer"><Icon name="share" />Open website</a>
                  <button className="user-link" onClick={onSignOut}><Icon name="logout" />Sign out</button>
                </div>
              </>
            )}
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
      {searching && <QuickSearch orgs={orgs} onClose={() => setSearching(false)} />}
    </div>
  );
}
