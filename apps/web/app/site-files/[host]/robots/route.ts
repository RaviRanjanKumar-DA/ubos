import type { NextRequest } from 'next/server';
import { siteByHost } from '@/lib/customer-site';

/** robots.txt of a customer's own domain (the middleware sends it here). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ host: string }> }) {
  const { host } = await params;
  const f = await siteByHost(host).catch(() => null);
  const text = f ? `User-agent: *\nAllow: /\n${f.kind === 'website' ? `\nSitemap: https://${host}/sitemap.xml\n` : ''}` : 'User-agent: *\nDisallow: /\n';
  return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
