import { describe, expect, it } from 'vitest';
import { diffItems, isUuid, naturalKey, pickDeploy, remapIds, samplePerson, sandboxSlug, sandboxTimeLeft, stable, unknownIds, SANDBOX_COPY } from './sandbox';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';

describe('sandbox helpers', () => {
  it('remaps ids anywhere inside values and keeps others', () => {
    const map = new Map([[A, B]]);
    const d = new Date('2026-01-01');
    expect(remapIds({ x: A, y: [A, 'z', 3], n: null, d, deep: { a: A } }, map)).toEqual({ x: B, y: [B, 'z', 3], n: null, d, deep: { a: B } });
    expect(remapIds(5, map)).toBe(5);
  });
  it('finds ids that live does not know', () => {
    expect([...unknownIds({ a: A, b: [B, 'text'], c: { d: C } }, new Set([A]))].sort()).toEqual([B, C]);
    expect(isUuid('nope')).toBe(false);
  });
  it('makes clearly fake sample people', () => {
    const p = samplePerson(0);
    expect(p.email.endsWith('.invalid')).toBe(true);
    expect(p.mobile).toMatch(/^\+9190000\d{5}$/);
    expect(samplePerson(1).mobile).not.toBe(p.mobile);
  });
  it('adds and changes but never deletes', () => {
    const live = [
      { kind: 'stage' as const, key: 's1', label: 'New', data: { name: 'New', color: '#fff' } },
      { kind: 'stage' as const, key: 's2', label: 'Gone', data: { name: 'Gone' } },
    ];
    const sb = [
      { kind: 'stage' as const, key: 's1', label: 'New', data: { name: 'New', color: '#000' } },
      { kind: 'label' as const, key: 'new:1', label: 'VIP', data: { name: 'VIP' } },
      { kind: 'stage' as const, key: 'new:2', label: 'Demo', data: { name: 'Demo' } },
    ];
    const d = diffItems(live, sb);
    expect(d.map((x) => `${x.kind}:${x.action}:${x.label}`)).toEqual(['stage:add:Demo', 'stage:change:New', 'label:add:VIP']);
    expect(d.find((x) => x.action === 'change')!.changed).toEqual(['color']);
  });
  it('compares JSON regardless of key order', () => {
    expect(stable({ b: 1, a: [{ y: 2, x: 1 }] })).toBe(stable({ a: [{ x: 1, y: 2 }], b: 1 }));
    expect(diffItems([{ kind: 'rule', key: 'r', label: 'R', data: { actions: { b: 1, a: 2 } } }], [{ kind: 'rule', key: 'r', label: 'R', data: { actions: { a: 2, b: 1 } } }])).toEqual([]);
  });
  it('builds natural keys and picks columns', () => {
    expect(naturalKey('field', 'w', { key: 'Budget ' })).toBe('w|budget');
    expect(naturalKey('option', 'w', { kind: 'lead_source', value: 'Web' })).toBe('w|lead_source|web');
    expect(naturalKey('label', null, { name: 'VIP' })).toBe('-|vip');
    expect(pickDeploy('label', { name: 'x', color: '#1', id: A, tenantId: B })).toEqual({ name: 'x', color: '#1', isArchived: null });
  });
  it('makes a sandbox address within 40 characters', () => {
    const s = sandboxSlug('a-very-long-organization-code-that-fills-forty', 'k3x9');
    expect(s.length).toBeLessThanOrEqual(40);
    expect(s.endsWith('-sandbox-k3x9')).toBe(true);
    expect(sandboxSlug('acme', 'k3x9')).toBe('acme-sandbox-k3x9');
  });
  it('shows time left', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    expect(sandboxTimeLeft('2026-01-03T05:00:00Z', now)).toBe('2 days left');
    expect(sandboxTimeLeft('2026-01-01T03:00:00Z', now)).toBe('3 hours left');
    expect(sandboxTimeLeft('2025-12-31T00:00:00Z', now)).toBe('expired');
  });
  it('never copies customer data or credentials', () => {
    for (const bad of ['Lead', 'Customer', 'IntegrationConnection', 'ApiKey', 'Webhook', 'Session', 'MailAccount', 'CalendarAccount', 'Activity', 'Ticket', 'Invoice'])
      expect(SANDBOX_COPY as readonly string[]).not.toContain(bad);
  });
});
