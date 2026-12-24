'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { gtmId, isTagPage } from '@ubos/ui/google-tag';

const ID = gtmId(process.env.NEXT_PUBLIC_GTM_ID);
type TagWindow = Window & { dataLayer?: unknown[] };

let firstPath: string | undefined;
let loaded = false;

/** Google's snippet from Tag Manager, added once per page load. */
function load(id: string) {
  loaded = true;
  const w = window as TagWindow;
  const layer = (w.dataLayer = w.dataLayer || []);
  // Google reads the `arguments` object itself, so this can't be an arrow function or push a plain array.
  function gtag(..._args: unknown[]) { layer.push(arguments); } // eslint-disable-line prefer-rest-params
  gtag('js', new Date());
  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtm.js?id=${id}`;
  document.head.appendChild(s);
}

/**
 * Google Tag Manager on the marketing pages only (packages/ui/google-tag.mjs lists them). Off when no container is set
 * (NEXT_PUBLIC_GTM_ID) or the browser asks not to be tracked, the same rule as our own visitor count (sendSiteHit).
 */
export function GoogleTag() {
  const path = usePathname();
  useEffect(() => {
    if (!ID || !path) return;
    firstPath ??= path;
    if (loaded) {
      // In-app navigation keeps scripts running, so a tagged page must never turn into sign-in or the app. Links there
      // are plain <a> (full page load); this catches any that is missed.
      if (!isTagPage(path)) window.location.reload();
      return;
    }
    // The browser keeps the policy of the page it opened first, so the tag can only load if that was a tagged page.
    if (!isTagPage(path) || !isTagPage(firstPath)) return;
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
    if (nav.doNotTrack === '1' || nav.globalPrivacyControl) return;
    load(ID);
  }, [path]);
  return null;
}
