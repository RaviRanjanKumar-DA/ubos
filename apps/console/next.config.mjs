import { fileURLToPath } from 'node:url';
import { contentSecurityPolicy, cspReportUri } from '../../packages/ui/csp.mjs';

/**
 * UBOS Platform Console (admin.ubos.in). Every page is private: never framed by another site, never indexed.
 * The shared UI (@ubos/ui) ships as TypeScript source, so Next compiles it with this app.
 */
const prod = process.env.NODE_ENV === 'production';

const headers = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
  { key: 'Permissions-Policy', value: 'geolocation=(), microphone=(), camera=(), payment=(), browsing-topics=()' },
  { key: 'X-Frame-Options', value: 'DENY' },
  // Full policy (packages/ui/csp.mjs) on production builds; `next dev` needs eval and its own socket.
  {
    key: 'Content-Security-Policy',
    value: prod && process.env.CSP !== 'off'
      ? contentSecurityPolicy({ apiUrl: process.env.NEXT_PUBLIC_API_URL, frameAncestors: "'none'", reportUri: cspReportUri(process.env.NEXT_PUBLIC_API_URL) })
      : "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ...(prod ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
];

const nextConfig = {
  // NEXT_OUTPUT=standalone: self-contained server for hosts without a package install (cPanel Node.js App).
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? { output: 'standalone', outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)) }
    : {}),
  reactStrictMode: true,
  poweredByHeader: false,
  compress: process.env.NEXT_COMPRESS !== 'off', // off on cPanel: LiteSpeed compresses with Brotli instead
  // @ubos/shared is compiled from its TypeScript source here (not its CommonJS dist), so the bundler keeps only what a
  // page uses: a page that needs one helper no longer ships the whole package (about 200 kB) to the browser.
  transpilePackages: ['@ubos/ui', '@ubos/shared'],
  webpack(config) {
    config.resolve.alias = { ...config.resolve.alias, '@ubos/shared$': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) };
    return config;
  },
  async headers() {
    return [{ source: '/:path*', headers }];
  },
};

export default nextConfig;
