// Every integration in the catalogue has its brand logo, so no card falls back to letters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

test('every integration has a logo file', () => {
  const source = readFileSync(new URL('../src/modules/integrations.controller.ts', import.meta.url), 'utf8');
  const keys = [...source.matchAll(/^ {2}(\w+): \{ name: /gm)].map((m) => m[1]);
  assert.ok(keys.length > 90, `only ${keys.length} integrations found`);
  const missing = keys.filter((k) => !existsSync(new URL(`../../web/public/integrations/${k}.webp`, import.meta.url)));
  assert.deepEqual(missing, [], 'add apps/web/public/integrations/<key>.webp, see docs/INTEGRATION_LOGOS.md');
});
