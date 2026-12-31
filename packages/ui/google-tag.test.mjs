import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contentSecurityPolicy } from './csp.mjs';
import { TAG_CSP, gtmId, isTagPage } from './google-tag.mjs';

test('only a real container id is accepted', () => {
  assert.equal(gtmId(' GTM-P2C4BQ6T '), 'GTM-P2C4BQ6T');
  for (const bad of [undefined, null, '', 'G-ABC123', 'gtm-p2c4bq6t', 'GTM-AB"><script>', 'https://evil.example/GTM-P2C4BQ6T']) assert.equal(gtmId(bad), null);
});

test('marketing pages are tagged; pages with passwords or business data are not', () => {
  for (const p of ['/', '/pricing', '/features', '/industries', '/industries/real-estate', '/legal/privacy', '/welcome']) assert.equal(isTagPage(p), true, p);
  for (const p of ['/login', '/signup', '/buy', '/app', '/app/leads', '/console', '/portal/abc', '/f/abc/form', '/lp/abc/x', '/print/invoice/1', '/oauth/consent', '/featuresx', '/pricing/x']) assert.equal(isTagPage(p), false, p);
});

test('the policy names Google only when asked to, and still has no eval', () => {
  const o = { apiUrl: 'https://api.ubos.in' };
  assert.ok(!/google/.test(contentSecurityPolicy(o)));
  const p = contentSecurityPolicy({ ...o, extraSources: TAG_CSP });
  assert.match(p, /script-src [^;]*https:\/\/www\.googletagmanager\.com/);
  assert.match(p, /connect-src [^;]*https:\/\/\*\.google-analytics\.com/);
  assert.ok(!/unsafe-eval/.test(p));
  assert.throws(() => contentSecurityPolicy({ ...o, extraSources: { 'scripts-src': ['https://x.example'] } }));
});
