import { describe, expect, it } from 'vitest';
import { baseLanguage, isLanguage, pickTemplateVersion, screenLanguage } from './languages';

describe('languages', () => {
  it('knows Indian languages', () => {
    expect(isLanguage('hi')).toBe(true);
    expect(isLanguage('xx')).toBe(false);
    expect(baseLanguage('en_US')).toBe('en');
  });
  it('screen language: own choice, then organization, then English; untranslated ones fall back', () => {
    expect(screenLanguage('hi', 'en')).toBe('hi');
    expect(screenLanguage(null, 'hi')).toBe('hi');
    expect(screenLanguage('ta', null)).toBe('en');
    expect(screenLanguage('ta', 'hi')).toBe('hi');
  });
  it('picks the template version in the customer language', () => {
    const en = { id: '1', language: 'en_US' }, hi = { id: '2', language: 'hi' }, mr = { id: '3', language: 'mr' };
    expect(pickTemplateVersion(en, [en, hi, mr], 'hi').id).toBe('2');
    expect(pickTemplateVersion(hi, [en, hi, mr], 'en').id).toBe('1');
    expect(pickTemplateVersion(en, [en, hi], 'ta').id).toBe('1');
    expect(pickTemplateVersion(en, [en, hi], null).id).toBe('1');
    expect(pickTemplateVersion(en, [en, hi], 'en').id).toBe('1');
  });
});
