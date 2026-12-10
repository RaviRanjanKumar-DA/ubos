import { describe, expect, it } from 'vitest';
import { contractBlocks, fillContract, signersDue, unfilledFields, validSignatureImage } from './contracts';

describe('contracts', () => {
  it('fills merge fields and marks the missing ones', () => {
    const r = fillContract('Hello {{customer.name}}, quote {{ quote.number }} — {{lead.budget}} {{nope}}', { 'customer.name': 'Ravi', 'quote.number': 'Q-1', 'lead.budget': '' });
    expect(r.text).toBe('Hello Ravi, quote Q-1 — ________ ________');
    expect(r.missing.sort()).toEqual(['lead.budget', 'nope']);
    expect(unfilledFields('{{a.b}} x {{A.B}} {{c}}')).toEqual(['a.b', 'c']);
  });
  it('turns the document into safe blocks (never HTML)', () => {
    const b = contractBlocks('# Title\n\nHello **world** <script>x</script>\n- one\n---\n## Sub');
    expect(b.map((x) => x.t)).toEqual(['h1', 'blank', 'p', 'li', 'hr', 'h2']);
    expect(b[2]).toEqual({ t: 'p', parts: [{ text: 'Hello ', bold: false }, { text: 'world', bold: true }, { text: ' <script>x</script>', bold: false }] });
  });
  it('knows who may sign now', () => {
    const s = [{ position: 2, status: 'pending' }, { position: 1, status: 'signed' }, { position: 3, status: 'pending' }];
    expect(signersDue(s, true).map((x) => x.position)).toEqual([2]);
    expect(signersDue(s, false).map((x) => x.position)).toEqual([2, 3]);
    expect(signersDue([{ position: 1, status: 'declined' }, { position: 2, status: 'pending' }], false)).toEqual([]);
  });
  it('accepts only PNG signature images of sensible size', () => {
    expect(validSignatureImage(`data:image/png;base64,${'A'.repeat(400)}`)).toBe(true);
    expect(validSignatureImage('data:image/svg+xml;base64,AAAA')).toBe(false);
    expect(validSignatureImage('data:image/png;base64,abc')).toBe(false);
  });
});
