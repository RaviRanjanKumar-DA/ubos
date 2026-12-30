import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionText, levelOf, personState, withLevel } from './staff.ts';

test('one area is set to a level without touching the others', () => {
  const list = ['leads.view', 'billing.view', 'billing.manage'];
  assert.deepEqual(withLevel(list, 'billing', 'none'), ['leads.view']);
  assert.deepEqual(withLevel(list, 'leads', 'manage'), ['billing.view', 'billing.manage', 'leads.view', 'leads.manage']);
  assert.equal(levelOf(list, 'billing'), 'manage');
  assert.equal(levelOf(list, 'leads'), 'view');
  assert.equal(levelOf(list, 'keys'), 'none');
});

test('a person has one clear state, and actions read as words', () => {
  const p = { isActive: true, setup: null, locked: false, firstPasswordOver: false };
  assert.equal(personState(p).label, 'Active');
  assert.equal(personState({ ...p, setup: 'password' }).label, 'Not signed in yet');
  assert.equal(personState({ ...p, isActive: false, locked: true }).label, 'Switched off');
  assert.equal(actionText('platform.staff_added'), 'Added a person');
  assert.equal(actionText('platform.tenant_profile_updated'), 'Tenant profile updated');
  assert.equal(actionText('constructor'), 'Constructor');
});
