import { ImageResponse } from 'next/og';
import { SITE } from '@/lib/seo';

/** The share image used by Open Graph and Twitter cards (1200x630), drawn at build time from the brand name. */
export const alt = `${SITE.name} | ${SITE.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OgImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 80, background: 'linear-gradient(135deg, #2a1a7a 0%, #5a3bd6 55%, #8d6cff 100%)', color: '#fff', fontFamily: 'sans-serif' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
          <div style={{ width: 96, height: 96, borderRadius: 26, background: '#fff', color: '#5a3bd6', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 60, fontWeight: 800 }}>{SITE.name.charAt(0)}</div>
          <div style={{ fontSize: 64, fontWeight: 800 }}>{SITE.name}</div>
        </div>
        <div style={{ fontSize: 52, fontWeight: 700, marginTop: 48, lineHeight: 1.2 }}>Every lead, call and rupee, in one place.</div>
        <div style={{ fontSize: 30, marginTop: 24, opacity: 0.85 }}>Leads · Calling · WhatsApp · GST invoices · Field sales · HR · Reports</div>
      </div>
    ),
    size,
  );
}
