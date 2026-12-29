import { PUBLIC_API } from './public-api';

export interface Look { name: string; title: string; color: string; icon: string }

/** Name, colour and icon of a business's own app; null while it has none. Runs on the server only. */
export async function portalLook(org: string): Promise<Look | null> {
  if (!/^[a-z0-9-]{1,60}$/i.test(org)) return null;
  try {
    const r = await fetch(`${PUBLIC_API}/portal/v1/${org}/app`, { next: { revalidate: 60 }, signal: AbortSignal.timeout(4000) });
    return r.ok ? ((await r.json()) as Look) : null;
  } catch { return null; }
}
export const appIcon = (org: string, look: Pick<Look, 'icon'>, size: 192 | 512) => `${PUBLIC_API}/portal/v1/${encodeURIComponent(org)}/app/icon/${size}?v=${encodeURIComponent(look.icon)}`;
