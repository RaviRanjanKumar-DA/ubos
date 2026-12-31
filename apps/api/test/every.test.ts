import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { every } from '../src/common/every.ts';

test('a failing round is logged and the next one still runs', async () => {
  const errors: unknown[] = [];
  let runs = 0;
  await new Promise<void>((done) => {
    const t = every(2, async () => { runs++; if (runs === 1) throw new Error('no connection'); clearInterval(t); done(); }, { error: (m: unknown) => { errors.push(m); } });
  });
  assert.equal(runs, 2);
  assert.deepEqual(errors, ['no connection']);
});

test('no timer starts a tick on its own, where an error would stop the server', () => {
  const src = join(import.meta.dirname, '../src');
  const bad = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && /setInterval\(\(\) => void this\.\w+\(\)[,)]/.test(readFileSync(join(src, f), 'utf8')));
  assert.deepEqual(bad, []);
});
