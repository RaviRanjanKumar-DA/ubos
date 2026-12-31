import { describe, expect, it } from 'vitest';
import { readMetaTemplate, waCannotSend, waComponents, waNeeds, waSendComponents, waTemplateProblems, waText, waValue, type WaTemplate } from './wa-templates';

const t: WaTemplate = {
  name: 'class_reminder', language: 'en', category: 'utility', body: 'Hello {{1}}, your class is at {{2}} today.', variables: ['first_name', 'class_time'],
  extras: { header: { format: 'TEXT', text: 'Class of {{1}}', fill: 'batch', example: 'Maths' }, footer: 'Reply STOP to stop', examples: ['Asha', '5 pm'], buttons: [{ type: 'QUICK_REPLY', text: 'I will come' }, { type: 'URL', text: 'Join', url: 'https://x.in/c/{{1}}', fill: 'text:a b', example: 'abc' }] },
};
const value = (f: string) => (f.startsWith('text:') ? f.slice(5) : ({ first_name: 'Asha', class_time: '5 pm', batch: 'Maths' })[f] ?? '');

describe('WhatsApp templates', () => {
  it('accepts a good one and explains a bad one', () => {
    expect(waTemplateProblems(t)).toEqual([]);
    const bad = waTemplateProblems({ ...t, body: '{{1}} {{3}}', extras: { footer: 'x {{1}}', buttons: [{ type: 'QUICK_REPLY', text: 'A' }, { type: 'URL', text: 'B', url: 'http://x' }, { type: 'QUICK_REPLY', text: 'a' }] } });
    expect(bad.length).toBeGreaterThanOrEqual(6);
  });
  it('makes the approval request and reads it back', () => {
    const c = waComponents(t);
    expect(c[0]).toMatchObject({ type: 'HEADER', example: { header_text: ['Maths'] } });
    expect(c[1]).toMatchObject({ example: { body_text: [['Asha', '5 pm']] } });
    const back = readMetaTemplate({ id: '9', name: t.name, language: 'en', category: 'UTILITY', status: 'APPROVED', components: c as never });
    expect(back).toMatchObject({ metaId: '9', status: 'approved', category: 'utility', body: t.body, blanks: 2, extras: { footer: 'Reply STOP to stop', buttons: [{ type: 'QUICK_REPLY' }, { url: 'https://x.in/c/{{1}}' }] } });
  });
  it('numbers named blanks and names what it cannot send', () => {
    const r = readMetaTemplate({ name: 'n', status: 'APPROVED', components: [{ type: 'BODY', text: 'Hi {{first_name}}, pay {{amount}} {{first_name}}' }, { type: 'CAROUSEL' }] });
    expect(r).toMatchObject({ body: 'Hi {{1}}, pay {{2}} {{1}}', paramNames: ['first_name', 'amount'], extras: { cannot: ['carousel'] } });
    expect(waCannotSend({ status: 'approved', body: r.body, variables: ['name', 'text:5'], extras: r.extras })).toContain('carousel');
  });
  it('fills everything when sending', () => {
    expect(waNeeds(t)).toEqual(['first_name', 'class_time', 'batch', 'text:a b']);
    const c = waSendComponents(t, value);
    expect(c.map((x) => x.type)).toEqual(['header', 'body', 'button']);
    expect(c[2]).toMatchObject({ index: '1', parameters: [{ text: 'a%20b' }] });
    expect(waText(t, value)).toBe('*Class of Maths*\nHello Asha, your class is at 5 pm today.\n\nReply STOP to stop');
    expect(waValue('a\n\nb')).toBe('a b');
    expect(waValue('')).toBe('-');
    expect(waCannotSend({ status: 'paused', body: 'x', variables: [], extras: {} })).toContain('Paused');
    expect(waCannotSend({ status: 'approved', body: 'x', variables: [], extras: { header: { format: 'IMAGE' } } })).toContain('photo');
  });
});
