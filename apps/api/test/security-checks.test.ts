// The owner's Security page: what counts as done, to do, or only a note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { securityChecks, type SecurityFacts } from '../src/platform/security-checks.ts';

const good: SecurityFacts = {
  env: { COOKIE_SECURE: 'true', TRUST_PROXY: 'loopback', NODE_ENV: 'production' }, console: { total: 1, without2fa: 0 }, keys: { old: 0 },
  sites: [{ host: 'ubos.in', result: 'yes', plain: 'redirects' }],
};
const state = (f: SecurityFacts, key: string) => securityChecks(f).find((c) => c.key === key)?.state;

test('a well set up server has nothing to do', () => {
  assert.deepEqual([...new Set(securityChecks(good).map((c) => c.state))], ['ok']);
});

test('each missing setting is a to do', () => {
  assert.equal(state({ ...good, console: { total: 2, without2fa: 1 } }, 'console_2fa'), 'todo');
  assert.equal(state({ ...good, env: { ...good.env, APP_ENV: 'development' } }, 'dev_mode'), 'todo');
  assert.equal(state({ ...good, env: { TRUST_PROXY: '1' } }, 'https_cookies'), 'todo');
  assert.equal(state({ ...good, env: { ...good.env, TRUST_PROXY: 'true' } }, 'visitor_address'), 'todo');
  assert.equal(state({ ...good, env: { COOKIE_SECURE: 'true' } }, 'visitor_address'), 'todo');
});

test('the quantum-safe check never claims what it did not see', () => {
  for (const [result, want] of [['yes', 'ok'], ['no', 'todo'], ['unreachable', 'info'], ['cannot_check', 'info']] as const) {
    assert.equal(state({ ...good, sites: [{ host: 'ubos.in', result }] }, 'quantum:ubos.in'), want);
  }
});

test('an address that answers without https is a to do', () => {
  for (const [plain, want] of [['redirects', 'ok'], ['open', 'todo'], ['unknown', 'info']] as const) {
    assert.equal(state({ ...good, sites: [{ host: 'ubos.in', result: 'yes', plain }] }, 'plain:ubos.in'), want);
  }
});
