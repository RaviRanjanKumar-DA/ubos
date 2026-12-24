import { describe, expect, it } from 'vitest';
import { certificateNumber, cleanCertificateCode, courseProgress, showCertificateCode } from './certificates';

describe('certificates', () => {
  it('numbers and codes', () => {
    expect(certificateNumber(7)).toBe('C-00007');
    expect(certificateNumber(123456)).toBe('C-123456');
    expect(showCertificateCode('ABCDEFGH2345')).toBe('ABCD-EFGH-2345');
    expect(cleanCertificateCode(' abcd-efgh 2345')).toBe('ABCDEFGH2345');
    for (const bad of ['', 'ABCD', 'ABCDEFGH234O', 'ABCDEFGH23456', '../../etc/pass']) expect(cleanCertificateCode(bad)).toBeNull();
  });
  it('a course is finished when every video was watched', () => {
    expect(courseProgress(['a', 'b'], ['b', 'x'])).toEqual({ done: 1, of: 2, finished: false });
    expect(courseProgress(['a', 'b'], ['b', 'a']).finished).toBe(true);
    expect(courseProgress([], []).finished).toBe(false);
  });
});
