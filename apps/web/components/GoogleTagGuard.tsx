'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { isTagPage } from '@ubos/ui/google-tag';

/**
 * In-app navigation keeps scripts running, so a page with the Google tag must never turn into sign-in or the app.
 * Links there are plain <a> (full page load); this reloads the page if one is missed.
 */
export function GoogleTagGuard() {
  const path = usePathname();
  useEffect(() => {
    if (path && (window as Window & { ubosTag?: number }).ubosTag && !isTagPage(path)) window.location.reload();
  }, [path]);
  return null;
}
