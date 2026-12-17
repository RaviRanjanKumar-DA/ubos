'use client';

import { useEffect } from 'react';
import Script from 'next/script';
import { rememberFirstVisit, trackingScriptUrl } from '@/lib/first-visit';

const TRACKING = trackingScriptUrl(process.env.NEXT_PUBLIC_SITE_TRACKING_URL, process.env.NEXT_PUBLIC_API_URL);

/** On the public website: remembers where the first visit came from, and loads your workspace's visitor tracking if set. */
export function SiteVisit() {
  useEffect(() => { rememberFirstVisit(); }, []);
  return TRACKING ? <Script src={TRACKING} strategy="afterInteractive" /> : null;
}
