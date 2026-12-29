import { describe, expect, it } from 'vitest';
import { atLeast, bytesText, fileRefused, folderLevel, freeName, previewType, safeItemName } from './files';

const me = { userId: 'u1', teamId: 't1', roleIds: ['r1'] }, f = { ownerId: 'x', everyone: null };
describe('shared files', () => {
  it('takes the best right a person has', () => {
    expect(folderLevel(f, [], me)).toBeNull();
    expect(folderLevel({ ...f, ownerId: 'u1' }, [], me)).toBe('manage');
    expect(folderLevel({ ...f, everyone: 'view' }, [{ kind: 'team', refId: 't1', level: 'edit' }], me)).toBe('edit');
    expect(folderLevel(f, [{ kind: 'role', refId: 'r1', level: 'view' }, { kind: 'user', refId: 'u1', level: 'manage' }], me)).toBe('manage');
    expect(folderLevel(f, [{ kind: 'user', refId: 't1', level: 'manage' }, { kind: 'team', refId: 'u1', level: 'edit' }], me)).toBeNull();
    expect(folderLevel(f, [{ kind: 'team', refId: 't1', level: 'edit' }], { ...me, teamId: null })).toBeNull();
    expect([atLeast(null, 'view'), atLeast('view', 'edit'), atLeast('manage', 'edit')]).toEqual([false, false, true]);
  });
  it('cleans names but keeps Hindi', () => {
    expect(safeItemName(' अनुबंध 2026.pdf ')).toBe('अनुबंध 2026.pdf');
    expect(safeItemName('../../etc/passwd')).toBe('_.._etc_passwd');
    expect(safeItemName('bill\u202efdp.exe')).toBe('billfdp.exe');
    expect(safeItemName(`${'a'.repeat(300)}.docx`)).toHaveLength(150);
    expect(safeItemName(`${'a'.repeat(300)}.docx`).endsWith('.docx')).toBe(true);
    expect(safeItemName(' .. ')).toBe('');
  });
  it('finds a free name', () => {
    expect(freeName('a.pdf', ['b.pdf'])).toBe('a.pdf');
    expect(freeName('A.pdf', ['a.pdf', 'a (2).pdf'])).toBe('A (3).pdf');
    expect(freeName('Bills', ['bills'])).toBe('Bills (2)');
  });
  it('keeps programs out, also under another name', () => {
    expect(fileRefused('setup.EXE')).toBeTruthy();
    expect(fileRefused('page.html')).toBeTruthy();
    expect(fileRefused('bill.pdf', new Uint8Array([0x4d, 0x5a, 0x90]))).toBeTruthy();
    expect(fileRefused('bill.pdf', new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBeNull();
    expect([previewType('a.PDF'), previewType('a.svg'), previewType('a.docx')]).toEqual(['application/pdf', null, null]);
  });
  it('writes sizes', () => { expect([0, 10, 2048, 3.44 * 1024 ** 2, 250 * 1024 ** 3].map(bytesText)).toEqual(['0 KB', '1 KB', '2 KB', '3.4 MB', '250 GB']); });
});
