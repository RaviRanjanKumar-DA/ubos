import { cache } from 'react';
import { cleanChoices, cleanSiteTexts, shownGroups, withOwnWords, type FeatureChoices } from '@ubos/shared';
import { DEMO_URL } from './site';

/** API address as the web server reaches it (API_INTERNAL_URL when the server should skip the public address). */
export const API = (process.env.API_INTERNAL_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
// The last answer: while the API restarts, a feature the owner switched off must not come back on the website.
let last: FeatureChoices = {};

let lastTexts = cleanSiteTexts(null);
/** The owner's own words (Platform Console → Website). Changes show within 5 minutes. */
export const siteTexts = cache(async () => {
  try {
    const r = await fetch(`${API}/public/v1/site/texts`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(3000) });
    if (r.ok) lastTexts = cleanSiteTexts(((await r.json()) as { texts?: unknown }).texts);
  } catch { /* API unreachable: keep the last answer */ }
  return lastTexts;
});
/** Where "Request a demo" goes: the owner's address, then the server's, then the free trial. */
export const demoUrl = async () => (await siteTexts()).demoUrl || DEMO_URL;

/** The features the website shows, after the owner's choices (Platform Console → Website features). Changes show within 5 minutes. */
export const siteGroups = cache(async () => {
  try {
    const r = await fetch(`${API}/public/v1/site/features`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(3000) });
    if (r.ok) last = cleanChoices(((await r.json()) as { choices?: unknown }).choices);
  } catch { /* API unreachable: keep the last answer */ }
  return withOwnWords(shownGroups(last), await siteTexts());
});
