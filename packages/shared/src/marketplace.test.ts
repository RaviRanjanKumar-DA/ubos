import { describe, expect, it } from 'vitest';
import { checkAppSettings, compareVersions, manifestProblems, manifestUrls, updateAsks, type AppManifest } from './marketplace';

const base: AppManifest = { scopes: ['leads:read'], events: [], settings: [], leadActions: [] };

describe('marketplace helpers', () => {
  it('accepts a small valid manifest', () => {
    expect(manifestProblems({ ...base, events: ['lead.won'], webhookUrl: 'https://app.example.com/hook', leadTab: { label: 'Info', url: 'https://app.example.com/tab' } })).toEqual([]);
  });
  it('finds problems people can fix', () => {
    const p = manifestProblems({
      scopes: ['leads:write', 'admin:all' as never], events: ['lead.won'], settings: [{ key: 'Bad Key', label: 'x', type: 'select' }, { key: 'a', label: 'a', type: 'text' }, { key: 'a', label: 'a', type: 'text' }],
      leadActions: [{ key: 'go', label: 'Go', url: 'http://app.example.com/go' }, { key: 'go', label: 'Go 2', url: 'https://u:p@app.example.com/go' }],
    });
    expect(p).toEqual(expect.arrayContaining([
      'Unknown permission admin:all', 'Events need a webhook address', 'A lead tab or lead buttons need the leads:read permission',
      'http://app.example.com/go must be an https:// address', 'https://u:p@app.example.com/go must not contain a user name or password',
      'Setting key Bad Key must be lowercase letters, digits and _', 'Setting Bad Key needs options', 'Setting a is listed twice', 'Lead button keys must be different',
    ]));
  });
  it('allows http only in development', () => {
    const m = { ...base, installUrl: 'http://localhost:4597/install' };
    expect(manifestProblems(m)).toHaveLength(1);
    expect(manifestProblems(m, true)).toEqual([]);
    expect(manifestUrls(m)).toEqual(['http://localhost:4597/install']);
  });
  it('checks settings and keeps secrets apart', () => {
    const defs = [
      { key: 'token', label: 'Token', type: 'secret' as const, required: true },
      { key: 'mode', label: 'Mode', type: 'select' as const, options: ['a', 'b'] },
      { key: 'sync', label: 'Sync', type: 'checkbox' as const },
      { key: 'name', label: 'Name', type: 'text' as const, required: true },
    ];
    expect(checkAppSettings(defs, { mode: 'c' }).errors).toEqual(['Token is required', 'Mode: choose one of the options', 'Name is required']);
    const ok = checkAppSettings(defs, { token: ' t1 ', mode: 'a', sync: true, name: 'X', extra: 'ignored' });
    expect(ok).toEqual({ plain: { mode: 'a', sync: true, name: 'X' }, secrets: { token: 't1' }, errors: [] });
    expect(checkAppSettings(defs, { name: 'X' }, { token: 'old' }).secrets).toEqual({ token: 'old' });
  });
  it('compares versions', () => {
    expect(compareVersions('1.2.10', '1.2.9')).toBe(1);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9', '1')).toBe(-1);
  });
  it('lists what an update newly asks for', () => {
    expect(updateAsks({ scopes: ['leads:read'], events: [] }, { ...base, scopes: ['leads:read', 'leads:write'], events: ['lead.won'] })).toEqual({ scopes: ['leads:write'], events: ['lead.won'] });
  });
});
