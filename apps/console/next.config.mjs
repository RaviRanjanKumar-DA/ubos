import { fileURLToPath } from 'node:url';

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
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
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
  transpilePackages: ['@ubos/ui'],
  async headers() {
    return [{ source: '/:path*', headers }];
  },
};

export default nextConfig;
