import { SITE_LIMITS, siteBlockDef, type SiteBlock, type SiteInfo } from '@ubos/shared';
import { api, apiUpload } from '@/lib/api';

export interface AdminPage { id: string; slug: string; title: string; inMenu: boolean; isHidden: boolean; seoTitle: string; seoDescription: string; blocks: SiteBlock[] }
export interface AdminSite { id: string; slug: string; name: string; color: string; language: 'en' | 'hi'; info: SiteInfo; isPublished: boolean; countVisitors: boolean; url: string }
export interface WebsiteData { site: AdminSite | null; pages: AdminPage[]; aiOn: boolean; org: string; forms: { value: string; label: string }[]; business: { name: string } | null }
export interface DomainRow { id: string; host: string; status: 'dns' | 'waiting' | 'live'; problem: string | null; records: { type: string; name: string; value: string }[] }

export const website = <T,>(path = '', method = 'GET', body?: unknown) => api<T>(`/api/v1/website${path}`, { method, body });

/** A new block with empty boxes; lists start with one line. */
export function newBlock(type: SiteBlock['type'], form: string): SiteBlock {
  const def = siteBlockDef(type)!;
  return { type, ...(def.list ? { items: [{}] } : {}), ...(type === 'form' ? { formSlug: form } : {}) };
}

/** Makes a photo small enough for a website (and drops the place it was taken), then uploads it. */
export async function uploadPicture(file: File): Promise<string> {
  const img = await createImageBitmap(file).catch(() => { throw new Error('This file is not a picture'); });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * k)); canvas.height = Math.max(1, Math.round(img.height * k));
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  const as = (type: string, quality?: number) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, quality));
  // Safari cannot write WebP and gives a PNG back; a photo is then sent as JPEG.
  let out = await as('image/webp', 0.82);
  if (out?.type !== 'image/webp') out = await as(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85);
  if (out && out.size > SITE_LIMITS.imageBytes) out = await as('image/jpeg', 0.7);
  if (!out) throw new Error('Could not read this picture');
  return (await apiUpload<{ ref: string }>('/api/v1/website/images', new Blob([out], { type: 'application/octet-stream' }))).ref;
}
