import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const prod = process.env.NODE_ENV === 'production';

// Applied to every route. Does not restrict framing (public forms must stay embeddable) — framing is handled below.
const baseline = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
  { key: 'Permissions-Policy', value: 'geolocation=(self), microphone=(), camera=(), payment=(), browsing-topics=()' },
  ...(prod ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
];
// The signed-in app, sign-in and print views can never be shown inside another site (clickjacking).
const noFraming = [{ key: 'X-Frame-Options', value: 'DENY' }, { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" }];
// Public marketing and sign-up pages: allow only same-origin framing. Public forms (/f, /e, /lp, /sign, /portal, /b, /g, /chat) are intentionally left embeddable.
const sameOrigin = [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }, { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" }];

const nextConfig = {
  // NEXT_OUTPUT=standalone: self-contained server for hosts without npm install (cPanel Node.js App, see docs/DEPLOY_CPANEL.md).
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? { output: 'standalone', outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)) }
    : {}),
  reactStrictMode: true,
  poweredByHeader: false, // don't advertise the framework
  // Shared UI and the console screens ship as TypeScript source (packages/ui, apps/console); Next compiles them here.
  transpilePackages: ['@ubos/ui', '@ubos/console'],
  async headers() {
    return [
      { source: '/:path*', headers: baseline },
      ...['/app/:path*', '/login', '/oauth/:path*', '/console/:path*', '/print/:path*'].map((source) => ({ source, headers: noFraming })),
      ...['/', '/pricing', '/features', '/features/:path*', '/industries', '/industries/:path*', '/legal/:path*', '/signup'].map((source) => ({ source, headers: sameOrigin })),
    ];
  },
};

export default nextConfig;
