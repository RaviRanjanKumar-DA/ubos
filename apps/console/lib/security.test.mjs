import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSummary, weakSpots } from './security.ts';

test('the summary counts done and to do, not notes', () => {
  assert.equal(checkSummary([{ state: 'ok' }, { state: 'todo' }, { state: 'info' }]), '1 of 2 protections in place');
});

test('weak spots are named, and a safe organization has none', () => {
  assert.deepEqual(weakSpots({ adminsWithout2fa: 0, locked: 0, blocked: 3 }), []);
  assert.deepEqual(weakSpots({ adminsWithout2fa: 1, locked: 2, blocked: 20 }), ['1 admin without two-factor', '2 accounts are locked now', 'Many blocked sign-ins this week']);
});
