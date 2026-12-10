import { describe, expect, it } from 'vitest';
import { contactInText, socialReplyMode } from './social';

describe('social inbox', () => {
  it('follows Meta’s reply window', () => {
    const now = Date.parse('2026-11-29T12:00:00Z');
    expect(socialReplyMode(null, now)).toBe('closed');
    expect(socialReplyMode(new Date(now - 3600_000), now)).toBe('response');
    expect(socialReplyMode(new Date(now - 3 * 86400_000), now)).toBe('human_agent');
    expect(socialReplyMode(new Date(now - 8 * 86400_000), now)).toBe('closed');
  });
  it('finds a mobile number or email typed in a chat', () => {
    expect(contactInText('Call me on 98765 43210 please')).toEqual({ mobile: '+919876543210', email: null });
    expect(contactInText('my no is +91-98765-43210, mail ravi@Example.com')).toEqual({ mobile: '+919876543210', email: 'ravi@example.com' });
    expect(contactInText('price for 2 rooms of 1200 sq ft?')).toEqual({ mobile: null, email: null });
    expect(contactInText('order 1234567890')).toEqual({ mobile: null, email: null }); // not a valid Indian mobile
  });
});
