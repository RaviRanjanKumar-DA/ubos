import { cache } from 'react';
import { cleanChoices, shownGroups, type FeatureChoices } from '@ubos/shared';

/** API address as the web server reaches it (API_INTERNAL_URL when the server should skip the public address). */
export const API = (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
// The last answer: while the API restarts, a feature the owner switched off must not come back on the website.
let last: FeatureChoices = {};

/** The features the website shows, after the owner's choices (Platform Console → Website features). Changes show within 5 minutes. */
export const siteGroups = cache(async () => {
  try {
    const r = await fetch(`${API}/public/v1/site/features`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(3000) });
    if (r.ok) last = cleanChoices(((await r.json()) as { choices?: unknown }).choices);
  } catch { /* API unreachable: keep the last answer */ }
  return shownGroups(last);
});
