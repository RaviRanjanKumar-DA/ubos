import type { Metadata, Viewport } from 'next';
import { appIcon, portalLook } from '@/lib/portal-look';

type Props = { params: Promise<{ org: string }>; children: React.ReactNode };

/** With an app of its own (8.35) the portal carries the business's name, icon and colour, so a phone can install it. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { org } = await params, look = await portalLook(org);
  if (!look) return {};
  return { title: { absolute: look.title }, applicationName: look.name, manifest: `/portal/${encodeURIComponent(org)}/app.webmanifest`, icons: { icon: appIcon(org, look, 192), apple: appIcon(org, look, 192) }, appleWebApp: { capable: true, title: look.name, statusBarStyle: 'default' } };
}
export async function generateViewport({ params }: Props): Promise<Viewport> {
  const look = await portalLook((await params).org);
  return look ? { themeColor: look.color } : {};
}

export default function Layout({ children }: Props) { return children; }
