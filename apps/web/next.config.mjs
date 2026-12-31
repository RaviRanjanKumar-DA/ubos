import { fileURLToPath } from 'node:url';
import { contentSecurityPolicy, cspReportUri } from '../../packages/ui/csp.mjs';
import { TAG_CSP, TAG_PAGES, gtmId } from '../../packages/ui/google-tag.mjs';

/** @type {import('next').NextConfig} */
const prod = process.env.NODE_ENV === 'production';

// Full Content-Security-Policy (packages/ui/csp.mjs) on production builds; `next dev` needs eval and its own socket.
// The API address is fixed at build time (NEXT_PUBLIC_API_URL), like the rest of the NEXT_PUBLIC_* settings.
const csp = (frameAncestors, extraSources) => contentSecurityPolicy({
  apiUrl: process.env.NEXT_PUBLIC_API_URL,
  extraOrigins: [process.env.NEXT_PUBLIC_SITE_TRACKING_URL],
  frameAncestors,
  extraSources,
  reportUri: cspReportUri(process.env.NEXT_PUBLIC_API_URL),
});
const policy = (frameAncestors, extraSources) => (prod && process.env.CSP !== 'off' ? csp(frameAncestors, extraSources) : `frame-ancestors ${frameAncestors}`);

// Applied to every route. Does not restrict framing (public forms must stay embeddable) — framing is handled below.
const baseline = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
  { key: 'Permissions-Policy', value: 'geolocation=(self), microphone=(self), camera=(self), payment=(), browsing-topics=()' },
  // Public forms, booking, event and chat pages can be embedded on any website, so any site may frame them.
  ...(prod && process.env.CSP !== 'off' ? [{ key: 'Content-Security-Policy', value: csp('*') }] : []),
];
// HTTPS only. On our own address this covers its subdomains too; on a customer's own domain (8.9) only that name, as we
// cannot know whether their other subdomains have certificates.
const ownHost = (() => { try { return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? '').hostname.replace(/^www\./, ''); } catch { return ''; } })();
const ours = [{ type: 'host', value: `(?:.*\\.)?${ownHost.replaceAll('.', '\\.')}` }];
const hsts = (value) => [{ key: 'Strict-Transport-Security', value }];
const https = !prod ? [] : !ownHost ? [{ source: '/:path*', headers: hsts('max-age=31536000; includeSubDomains') }] : [
  { source: '/:path*', has: ours, headers: hsts('max-age=31536000; includeSubDomains') },
  { source: '/:path*', missing: ours, headers: hsts('max-age=31536000') },
];
// The signed-in app, sign-in and print views can never be shown inside another site (clickjacking).
const noFraming = [{ key: 'X-Frame-Options', value: 'DENY' }, { key: 'Content-Security-Policy', value: policy("'none'") }];
// Public marketing and sign-up pages: allow only same-origin framing. Public forms (/f, /e, /lp, /sign, /portal, /b, /g, /chat) are intentionally left embeddable.
const sameOrigin = [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }, { key: 'Content-Security-Policy', value: policy("'self'") }];
// Marketing pages with Google Tag Manager (NEXT_PUBLIC_GTM_ID): the same, plus Google's addresses. No other page allows them.
const tagged = gtmId(process.env.NEXT_PUBLIC_GTM_ID) ? [{ key: 'Content-Security-Policy', value: policy("'self'", TAG_CSP) }] : null;

const nextConfig = {
  // NEXT_OUTPUT=standalone: self-contained server for hosts without npm install (cPanel Node.js App, see docs/DEPLOY_CPANEL.md).
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? { output: 'standalone', outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)) }
    : {}),
  reactStrictMode: true,
  poweredByHeader: false, // don't advertise the framework
  // The cPanel build sets NEXT_COMPRESS=off: LiteSpeed in front then compresses pages with Brotli (smaller than Next's
  // own gzip, which it would otherwise pass through unchanged). Everywhere else Next keeps compressing.
  compress: process.env.NEXT_COMPRESS !== 'off',
  // Shared UI and the console screens ship as TypeScript source (packages/ui, apps/console); Next compiles them here.
  // @ubos/shared is compiled from its TypeScript source here (not its CommonJS dist), so the bundler keeps only what a
  // page uses: a page that needs one helper no longer ships the whole package (about 200 kB) to the browser.
  transpilePackages: ['@ubos/ui', '@ubos/console', '@ubos/shared'],
  webpack(config) {
    config.resolve.alias = { ...config.resolve.alias, '@ubos/shared$': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) };
    return config;
  },
  async headers() {
    return [
      { source: '/:path*', headers: baseline },
      ...https,
      // Icons and logos in public/ have fixed names (no hash), so browsers keep them a week and refresh in the background.
      // Built JS/CSS under /_next/static already get a one-year immutable cache from Next.
      { source: '/:file(icon-192.png|icon-512.png|icon-maskable-512.png|logo.svg|email-logo.png)', headers: [{ key: 'Cache-Control', value: 'public, max-age=604800, stale-while-revalidate=86400' }] },
      { source: '/portal-sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
      { source: '/counter-sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
      { source: '/downloads/:file*', headers: [{ key: 'Cache-Control', value: 'public, max-age=3600' }] },
      ...['/app/:path*', '/counter', '/login', '/moved', '/oauth/:path*', '/console/:path*', '/print/:path*'].map((source) => ({ source, headers: noFraming })),
      ...['/', '/pricing', '/features', '/features/:path*', '/industries', '/industries/:path*', '/legal/:path*', '/signup', '/welcome'].map((source) => ({ source, headers: sameOrigin })),
      ...(tagged ? TAG_PAGES.map((source) => ({ source, headers: tagged })) : []),
    ];
  },
};

export default nextConfig;
