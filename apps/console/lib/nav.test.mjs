import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CUSTOMER_TABS, GROUPS, PAGES, allowedRoute, canOpen, openGroups, openTabs, customerHref, jumpHits, pageHref, parseRoute } from './nav.ts';

test('every page is in the side menu once, except My profile', () => {
  const listed = GROUPS.flatMap((g) => g.pages);
  assert.deepEqual([...listed, 'profile'].sort(), Object.keys(PAGES).sort());
});

test('addresses open the page and tab they were made for', () => {
  for (const page of Object.keys(PAGES)) {
    assert.equal(parseRoute(pageHref(page)).page, page);
    for (const [tab] of PAGES[page].tabs ?? []) assert.deepEqual(parseRoute(pageHref(page, tab)), { page, id: null, tab });
  }
  assert.deepEqual(parseRoute(customerHref('a/b c', 'modules')), { page: 'organizations', id: 'a/b c', tab: 'modules' });
  assert.deepEqual(parseRoute(customerHref('x')), { page: 'organizations', id: 'x', tab: 'overview' });
});

test('unknown addresses fall back safely', () => {
  for (const h of ['', '#', '#/', '#/nope', '#/constructor', '#/%E0%A4%A']) assert.equal(parseRoute(h).page, 'dashboard');
  assert.equal(parseRoute('#/settings/nope').tab, 'company');
});

test('quick search finds organizations, pages and tabs', () => {
  const orgs = [{ id: '1', name: 'ABC Group', slug: 'abc' }];
  assert.equal(jumpHits('abc', orgs)[0].href, '#/organizations/1');
  assert.ok(jumpHits('bank', orgs).some((h) => h.href === '#/settings/invoicing'));
  assert.ok(jumpHits('settings calling', orgs).some((h) => h.href === '#/settings/calling'));
  assert.equal(jumpHits('zzz', orgs).length, 0);
});

test('the menu shows only what the person may open', () => {
  const sales = ['leads.view', 'leads.manage', 'customers.view'];
  assert.deepEqual(openGroups(sales).map((g) => g.pages), [['organizations'], ['leads']]);
  assert.ok(canOpen('profile', []));
  assert.ok(!canOpen('settings', sales));
  assert.deepEqual(openTabs('settings', ['gateway.view']).map(([k]) => k), ['payment']);
  assert.ok(!jumpHits('orders', [], sales).length);
});

test('an address leads to something the person may open, or nowhere', () => {
  const sales = ['leads.view', 'customers.view'];
  assert.equal(allowedRoute(parseRoute(''), sales).page, 'organizations');
  assert.equal(allowedRoute(parseRoute('#/orders'), sales), null);
  assert.equal(allowedRoute(parseRoute('#/organizations/x/billing'), sales).tab, 'overview');
  assert.equal(allowedRoute(parseRoute('#/settings'), ['keys.view']).tab, 'encryption');
  assert.equal(allowedRoute(parseRoute(''), []), null);
  for (const [t] of CUSTOMER_TABS) assert.equal(allowedRoute(parseRoute(`#/organizations/x/${t}`), ['customers.view', 'licences.view', 'usage.view', 'billing.view']).tab, t);
});
