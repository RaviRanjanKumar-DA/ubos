import { useMemo, useSyncExternalStore } from 'react';
import { parseRoute, type Route } from './nav';

const listen = (cb: () => void) => { window.addEventListener('hashchange', cb); return () => window.removeEventListener('hashchange', cb); };

/** The page the address bar points at; follows links, back and forward. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(listen, () => window.location.hash, () => '');
  return useMemo(() => parseRoute(hash), [hash]);
}
/** Opens a console page from code (links use the href directly). */
export const openPage = (href: string) => { window.location.hash = href; };
