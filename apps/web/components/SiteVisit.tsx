'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import Script from 'next/script';
import { rememberFirstVisit, sendSiteHit, trackingScriptUrl } from '@/lib/first-visit';

const TRACKING = trackingScriptUrl(process.env.NEXT_PUBLIC_SITE_TRACKING_URL, process.env.NEXT_PUBLIC_API_URL);

/**
 * On the public website: remembers where the first visit came from, counts each page view for the owner panel's
 * visitor stats (cookie-free, see sendSiteHit), and loads your workspace's visitor tracking if set.
 */
export function SiteVisit() {
  const path = usePathname();
  useEffect(() => { rememberFirstVisit(); }, []);
  useEffect(() => { if (path) sendSiteHit(path); }, [path]);
  return TRACKING ? <Script src={TRACKING} strategy="afterInteractive" /> : null;
}
