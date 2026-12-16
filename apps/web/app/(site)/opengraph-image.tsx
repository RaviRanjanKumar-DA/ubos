import { ImageResponse } from 'next/og';
import { SITE } from '@/lib/seo';

/** The share image used by Open Graph and Twitter cards (1200x630), drawn at build time with the Signal Wave logo. */
export const alt = `${SITE.name} | ${SITE.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function OgImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 80, background: '#10241e', backgroundImage: 'radial-gradient(700px 380px at 92% 6%, rgba(232,137,28,.30), transparent 70%)', color: '#fff', fontFamily: 'sans-serif' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 28 }}>
          <svg width="112" height="112" viewBox="0 0 100 100">
            <g fill="none" stroke="#4cc9a4" strokeWidth={9} strokeLinecap="round">
              <path d="M33 30V52A17 17 0 0 0 67 52V30" />
              <path d="M14 36V52A36 36 0 0 0 86 52V12" />
            </g>
            <circle cx="50" cy="46" r="6.5" fill="#f3a640" />
          </svg>
          <div style={{ fontSize: 84, fontWeight: 700, letterSpacing: '0.02em' }}>{SITE.name}</div>
        </div>
        <div style={{ fontSize: 52, fontWeight: 700, marginTop: 48, lineHeight: 1.2 }}>Every lead, call and rupee, in one place.</div>
        <div style={{ fontSize: 30, marginTop: 24, color: '#b9cdc4' }}>Leads · Calling · WhatsApp · GST invoices · Field sales · HR · Reports</div>
      </div>
    ),
    size,
  );
}
