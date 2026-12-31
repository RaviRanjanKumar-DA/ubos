import { describe, expect, it } from 'vitest';
import { addressesFrom, moveTo, movedTarget } from './addresses';

const all = addressesFrom({ site: 'https://ubos.in/', app: 'https://app.ubos.in', pages: 'https://pages.ubos.in', admin: 'https://admin.ubos.in' });
const one = addressesFrom({ site: 'https://ubos.in' });

describe('one address per part (8.48)', () => {
  it('with only the website set, nothing moves', () => {
    for (const p of ['/', '/login', '/app/leads', '/f/a/b', '/portal/a', '/console', '/signup', '/nothing']) expect(moveTo('ubos.in', p, '', one), p).toBeNull();
    expect(addressesFrom({ site: 'https://ubos.in', app: 'ubos app', admin: 'javascript:alert(1)' })).toEqual(one);
  });
  it('old website links go to the address that has the page now, with their query', () => {
    expect(moveTo('ubos.in', '/f/acme/enquiry', '?ref=1', all)).toBe('https://pages.ubos.in/f/acme/enquiry?ref=1');
    expect(moveTo('ubos.in', '/sign/acme/tok', '', all)).toBe('https://app.ubos.in/sign/acme/tok');
    expect(moveTo('ubos.in', '/login/callback', '?org=a', all)).toBe('https://app.ubos.in/login/callback?org=a');
    expect(moveTo('ubos.in', '/app/leads', '?tab=mine', all)).toBe('https://ubos.in/moved?to=%2Fapp%2Fleads%3Ftab%3Dmine');
    expect(moveTo('www.ubos.in', '/login', '', all)).toBe('https://ubos.in/moved?to=%2Flogin');
    expect(moveTo('ubos.in', '/console/tenants', '', all)).toBe('https://admin.ubos.in/tenants');
  });
  it('what a device keeps under the old address stays open there', () => {
    for (const [p, q] of [['/counter', ''], ['/portal/acme', '?tab=bills'], ['/print/invoice/1', '?portal=acme']]) expect(moveTo('ubos.in', p, q, all), p).toBeNull();
  });
  it('each address shows only its own pages', () => {
    for (const p of ['/', '/pricing', '/signup', '/buy', '/legal/terms', '/moved', '/welcome', '/robots.txt']) expect(moveTo('ubos.in', p, '', all), p).toBeNull();
    for (const p of ['/login', '/app/leads', '/portal/acme', '/print/quote/1', '/counter']) expect(moveTo('app.ubos.in', p, '', all), p).toBeNull();
    for (const p of ['/w/acme/home', '/s/acme/shop', '/files/acme/tok']) expect(moveTo('pages.ubos.in', p, '', all), p).toBeNull();
    expect(moveTo('app.ubos.in', '/', '', all)).toBe('https://app.ubos.in/app/dashboard');
    expect(moveTo('app.ubos.in', '/signup', '', all)).toBe('https://ubos.in/signup');
    expect(moveTo('app.ubos.in', '/w/acme/home', '', all)).toBe('https://pages.ubos.in/w/acme/home');
    expect(moveTo('pages.ubos.in', '/login', '', all)).toBe('https://app.ubos.in/login');
    expect(moveTo('pages.ubos.in', '/console', '', all)).toBe('https://admin.ubos.in/');
    expect(moveTo('shop.example.com', '/login', '', all)).toBeNull();
  });
  it('a move never leads to a second move', () => {
    for (const host of ['ubos.in', 'app.ubos.in', 'pages.ubos.in']) for (const p of ['/', '/login', '/app/x', '/f/a/b', '/pricing', '/portal/a', '/counter', '/oauth/consent']) {
      const to = moveTo(host, p, '', all);
      if (to) { const u = new URL(to); expect(moveTo(u.host, u.pathname, u.search, all), `${host}${p}`).toBeNull(); }
    }
  });
  it('the organization goes along, and nothing leads outside', () => {
    expect(movedTarget('/app/leads?tab=mine', { tenant: 'acme', workspaceId: 'w1' }, 'acme', all)).toBe('https://app.ubos.in/login/callback?org=acme&to=%2Fapp%2Fleads%3Ftab%3Dmine&moved=1&ws=w1');
    expect(movedTarget('/print/ubos-invoice/1?console=1', null, '', all)).toBe('https://app.ubos.in/print/ubos-invoice/1?console=1');
    expect(movedTarget('/login', null, 'acme', all)).toBe('https://app.ubos.in/login?org=acme');
    for (const bad of [null, '', '//evil.example', 'https://evil.example', '/\\evil', '/apple', '@evil.example', '/f/a/b']) expect(movedTarget(bad, null, '', all), String(bad)).toBe('https://app.ubos.in/login');
  });
});
