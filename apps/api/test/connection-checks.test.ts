// The owner's Connections page: what is on, what is missing, and that no setting's value ever leaves the server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectionChecks, type ConnectionFacts } from '../src/platform/connection-checks.ts';

const none: ConnectionFacts = { env: {}, payment: false, push: false, calling: false, sales: false, legal: false };
const find = (f: ConnectionFacts, key: string) => connectionChecks(f).find((c) => c.key === key)!;

test('an empty server says what is missing, and what is only optional', () => {
  assert.deepEqual(find(none, 'google').missing, ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET']);
  assert.equal(find(none, 'google').state, 'missing');
  assert.equal(find(none, 'turnstile').state, 'optional');
  assert.equal(find(none, 'calling').state, 'optional');
  assert.equal(find(none, 'legal').state, 'missing');
});

test('half a connection is not a connection', () => {
  const f = { ...none, env: { META_APP_ID: '1', META_APP_SECRET: ' ' } };
  assert.equal(find(f, 'meta').state, 'missing');
  assert.deepEqual(find(f, 'meta').missing, ['META_APP_SECRET', 'META_VERIFY_TOKEN']);
});

test('names and addresses are shown, values never', () => {
  const env = { API_PUBLIC_URL: 'https://api.example.com/', GOOGLE_CLIENT_ID: 'value-one', GOOGLE_CLIENT_SECRET: 'value-two', SMTP_HOST: 'value-three' };
  const text = JSON.stringify(connectionChecks({ ...none, env }));
  assert.ok(!text.includes('value-'));
  assert.equal(find({ ...none, env }, 'google').addresses?.[0].url, 'https://api.example.com/oauth/google/callback');
  assert.equal(find({ ...none, env }, 'google').state, 'on');
});
