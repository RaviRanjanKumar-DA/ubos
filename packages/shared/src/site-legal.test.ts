import { describe, expect, it } from 'vitest';
import { cleanLegal, legalMissing, publicLegal } from './site-legal';

const full = { name: 'Test Pvt Ltd', address: '1 Road, Patna', email: 'legal@example.com', phone: '', city: 'Patna', grievance: 'A. Person', show: true };
describe('legal details of the website', () => {
  it('shows them only when they are complete and switched on', () => {
    expect(publicLegal(full)?.name).toBe('Test Pvt Ltd');
    expect(publicLegal({ ...full, show: false })).toBeNull();
    expect(publicLegal({ ...full, show: 'yes' })).toBeNull();
    expect(publicLegal({ ...full, city: '  ' })).toBeNull();
    expect(publicLegal(null)).toBeNull();
    expect(publicLegal(full)).not.toHaveProperty('show');
  });
  it('says what is missing; the phone number is optional', () => {
    expect(legalMissing(cleanLegal({}))).toHaveLength(5);
    expect(legalMissing(cleanLegal(full))).toEqual([]);
  });
  it('keeps one-line texts of the right length and drops everything else', () => {
    const l = cleanLegal({ name: ' A\n B ', address: 5, city: 'x'.repeat(200), extra: 1 });
    expect(l).toEqual({ name: 'A B', address: '', email: '', phone: '', city: 'x'.repeat(80), grievance: '', show: false });
  });
});
