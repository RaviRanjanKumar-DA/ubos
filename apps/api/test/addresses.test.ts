// Which addresses the API uses for links, and which ones a browser may call it from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addresses, consoleBase, ownOrigins, pagesOnlyOrigin } from '../src/common/addresses.ts';

const set = (v: Record<string, string>) => { for (const k of ['WEB_ORIGIN', 'APP_URL', 'PAGES_URL', 'ADMIN_URL']) if (v[k]) process.env[k] = v[k]; else delete process.env[k]; };

test('with only the website, every link stays there', () => {
  set({ WEB_ORIGIN: 'https://ubos.in/' });
  assert.deepEqual(addresses(), { site: 'https://ubos.in', app: 'https://ubos.in', pages: 'https://ubos.in', admin: null });
  assert.equal(consoleBase(), 'https://ubos.in/console');
  assert.deepEqual(ownOrigins(), ['https://ubos.in']);
  assert.equal(pagesOnlyOrigin(), null);
});

test('the address with customers’ pages is known as public only', () => {
  set({ WEB_ORIGIN: 'https://ubos.in', APP_URL: 'https://app.ubos.in', PAGES_URL: 'https://pages.ubos.in', ADMIN_URL: 'https://admin.ubos.in' });
  assert.equal(pagesOnlyOrigin(), 'https://pages.ubos.in');
  assert.equal(consoleBase(), 'https://admin.ubos.in');
  assert.equal(ownOrigins().length, 4);
  set({ WEB_ORIGIN: 'https://ubos.in', APP_URL: 'https://app.ubos.in', PAGES_URL: 'https://app.ubos.in' });
  assert.equal(pagesOnlyOrigin(), null);
});
