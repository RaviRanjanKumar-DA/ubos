import { appIcon, portalLook } from '@/lib/portal-look';

/** What a phone needs to install the portal under the business's own name (8.35). */
export async function GET(_req: Request, { params }: { params: Promise<{ org: string }> }) {
  const { org } = await params, look = await portalLook(org);
  if (!look) return new Response('Not found', { status: 404 });
  const home = `/portal/${encodeURIComponent(org)}`;
  const icons = ([192, 512] as const).flatMap((n) => ['any', 'maskable'].map((purpose) => ({ src: appIcon(org, look, n), sizes: `${n}x${n}`, type: 'image/png', purpose })));
  return new Response(JSON.stringify({ id: home, name: look.name, short_name: look.name, start_url: home, scope: home, display: 'standalone', theme_color: look.color, background_color: '#ffffff', icons }), { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=300' } });
}
