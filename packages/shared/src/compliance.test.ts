import { describe, expect, it } from 'vitest';
import { ANNEX_A_CONTROLS, POLICY_TEMPLATES, CONTROL_IDS, evidenceType, incidentClocks, postureScore, riskLevel, riskScore, safeFileName } from './compliance';

describe('compliance', () => {
  it('has the 93 Annex A controls of ISO 27001:2022', () => {
    expect(ANNEX_A_CONTROLS).toHaveLength(93);
    expect(ANNEX_A_CONTROLS.filter((c) => c.theme === 'org')).toHaveLength(37);
    expect(ANNEX_A_CONTROLS.filter((c) => c.theme === 'people')).toHaveLength(8);
    expect(ANNEX_A_CONTROLS.filter((c) => c.theme === 'physical')).toHaveLength(14);
    expect(ANNEX_A_CONTROLS.filter((c) => c.theme === 'tech')).toHaveLength(34);
    expect(ANNEX_A_CONTROLS.find((c) => c.id === 'A.8.24')?.title).toBe('Use of cryptography');
    expect(ANNEX_A_CONTROLS.find((c) => c.id === 'A.5.37')?.title).toBe('Documented operating procedures');
    expect(ANNEX_A_CONTROLS.find((c) => c.id === 'A.8.34')?.title).toBe('Protection of information systems during audit testing');
  });
  it('policy templates point at real controls', () => {
    for (const t of POLICY_TEMPLATES) for (const c of t.controls) expect(CONTROL_IDS.has(c)).toBe(true);
  });
  it('counts the CERT-In 6 hour and DPDP 72 hour clocks', () => {
    const d = new Date('2026-12-01T10:00:00Z');
    const c = incidentClocks({ detectedAt: d, certInReportable: true, personalData: true }, new Date('2026-12-01T15:00:00Z'));
    expect(c.certIn).toMatchObject({ done: false, late: false, minutesLeft: 60 });
    expect(c.dpb?.due.toISOString()).toBe('2026-12-04T10:00:00.000Z');
    const late = incidentClocks({ detectedAt: d, certInReportable: true, certInReportedAt: '2026-12-01T17:00:00Z', personalData: false });
    expect(late.certIn).toMatchObject({ done: true, late: true });
    expect(late.dpb).toBeNull();
  });
  it('scores risks and posture', () => {
    expect(riskScore(5, 5)).toBe(25); expect(riskScore(9, 0)).toBe(5);
    expect(riskLevel(4)).toBe('low'); expect(riskLevel(6)).toBe('medium'); expect(riskLevel(12)).toBe('high'); expect(riskLevel(20)).toBe('critical');
    expect(postureScore([{ key: 'a', title: '', ok: true, weight: 3, detail: '' }, { key: 'b', title: '', ok: false, weight: 1, detail: '' }, { key: 'c', title: '', ok: null, weight: 5, detail: '' }])).toBe(75);
  });
  it('accepts evidence files only when name and bytes agree', () => {
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    expect(evidenceType('policy.PDF', pdf)).toBe('pdf');
    expect(evidenceType('policy.png', pdf)).toBeNull();
    expect(evidenceType('x.html', new TextEncoder().encode('<html>'))).toBeNull();
    expect(evidenceType('x.txt', new TextEncoder().encode('  <svg onload=alert(1)>'))).toBeNull();
    expect(evidenceType('notes.txt', new TextEncoder().encode('Backup checked'))).toBe('txt');
    expect(evidenceType('x.exe', new Uint8Array([0x4d, 0x5a]))).toBeNull();
    expect(safeFileName('../../etc/"passwd"\r\n.pdf')).not.toMatch(/[\/"\r\n]|\.\./);
  });
});
