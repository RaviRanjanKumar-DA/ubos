import { describe, expect, it } from 'vitest';
import { portalColor, portalDocType, portalIdentifier, safeDocName } from './portal';

describe('customer portal', () => {
  it('reads an email or a mobile number to sign in with', () => {
    expect(portalIdentifier(' Ravi@Example.COM ')).toEqual({ kind: 'email', value: 'ravi@example.com' });
    expect(portalIdentifier('98765 43210')).toEqual({ kind: 'mobile', value: '+919876543210' });
    expect(portalIdentifier('+44 7700 900123')).toEqual({ kind: 'mobile', value: '+447700900123' });
    expect(portalIdentifier('abc')).toBeNull();
    expect(portalIdentifier('123')).toBeNull();
    expect(portalIdentifier('a@b')).toBeNull();
  });
  it('accepts only PDF and pictures, by their first bytes', () => {
    expect(portalDocType(new TextEncoder().encode('%PDF-1.7 ...'))).toBe('application/pdf');
    expect(portalDocType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]))).toBe('image/jpeg');
    expect(portalDocType(new TextEncoder().encode('<html>evil</html>'))).toBeNull();
  });
  it('cleans colours and file names', () => {
    expect(portalColor('#0A7F5C')).toBe('#0a7f5c');
    expect(portalColor('red; background:url(x)')).toBe('#5b3fd6');
    expect(safeDocName('../../etc/pass"wd\n.pdf')).toBe('.. .. etc pass wd .pdf');
    expect(safeDocName('')).toBe('document');
  });
});
