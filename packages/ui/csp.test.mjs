import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentSecurityPolicy, cspReportUri, originOf } from './csp.mjs';

const directives = (p) => Object.fromEntries(p.split('; ').map((d) => { const [k, ...v] = d.split(' '); return [k, v.join(' ')]; }));

test('allows only our own site, the API and Turnstile to run code and receive data', () => {
  const d = directives(contentSecurityPolicy({ apiUrl: 'https://api.ubos.in/', frameAncestors: "'none'", reportUri: cspReportUri('https://api.ubos.in') }));
  assert.equal(d['default-src'], "'self'");
  assert.equal(d['connect-src'], "'self' https://api.ubos.in https://challenges.cloudflare.com");
  assert.match(d['script-src'], /^'self' 'unsafe-inline' https:\/\/api\.ubos\.in https:\/\/challenges\.cloudflare\.com$/);
  assert.equal(d['object-src'], "'none'");
  assert.equal(d['base-uri'], "'self'");
  assert.equal(d['form-action'], "'self'");
  assert.equal(d['frame-ancestors'], "'none'");
  assert.equal(d['report-uri'], 'https://api.ubos.in/public/csp-report');
  assert.ok('upgrade-insecure-requests' in d);
  assert.ok(!/unsafe-eval/.test(d['script-src']));
});

test('adds a separate tracking script origin once, and ignores bad or non-web addresses', () => {
  const d = directives(contentSecurityPolicy({ apiUrl: 'https://api.ubos.in', extraOrigins: ['https://api.ubos.in/public/track/x/t.js', 'https://cdn.example.com/t.js', 'javascript:alert(1)', 'nonsense', undefined] }));
  assert.equal(d['connect-src'], "'self' https://api.ubos.in https://cdn.example.com https://challenges.cloudflare.com");
  assert.equal(d['frame-ancestors'], "'none'");
});

test('plain http (a local test build) gets no upgrade-insecure-requests and no report address without an API', () => {
  const p = contentSecurityPolicy({ apiUrl: 'http://localhost:4000', frameAncestors: '*' });
  assert.ok(!p.includes('upgrade-insecure-requests'));
  assert.ok(!p.includes('report-uri'));
  assert.equal(directives(p)['frame-ancestors'], '*');
  assert.equal(originOf('ftp://x'), null);
  assert.equal(cspReportUri(''), undefined);
});
