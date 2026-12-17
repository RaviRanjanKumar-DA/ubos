import { describe, expect, it } from 'vitest';
import { escapeHtml, mailHtml, safeHref, textToHtmlBlocks } from './mail-layout';

describe('branded email layout', () => {
  it('escapes everything the text contains', () => {
    const html = textToHtmlBlocks('Hello <script>alert(1)</script> & "you"');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;you&quot;');
    expect(escapeHtml(`'`)).toBe('&#39;');
  });
  it('turns only http(s) links into links, and a link alone on a line into a button', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('https://ubos.in/x?a=1&b=2')).toBe('https://ubos.in/x?a=1&b=2');
    const html = textToHtmlBlocks('Open this link:\nhttps://ubos.in/portal/abc?t=1&u=2\n\nOr read https://ubos.in/help. Thanks');
    expect(html).toContain('href="https://ubos.in/portal/abc?t=1&amp;u=2"');
    expect(html).toContain('>Open</a>');
    expect(html).toContain('href="https://ubos.in/help"');
    expect(html).not.toContain('help."');
    expect(textToHtmlBlocks('see javascript:alert(1)')).not.toContain('href');
  });
  it('highlights a one-time code only on a line about a code', () => {
    expect(textToHtmlBlocks('Your sign-up code is 482913.')).toContain('>482913</span>');
    expect(textToHtmlBlocks('Invoice 482913 is due')).not.toContain('</span>');
  });
  it('shows the UBOS logo for platform mail and the organization name for organization mail', () => {
    const platform = mailHtml({ subject: 'Code', text: 'Hi', logoUrl: 'https://ubos.in/email-logo.png', siteUrl: 'https://ubos.in' });
    expect(platform).toContain('src="https://ubos.in/email-logo.png"');
    expect(platform).toContain('>UBOS</td>');
    const org = mailHtml({ subject: 'Quote', text: 'Hi', org: { name: 'Acme <Traders>' }, logoUrl: 'https://ubos.in/email-logo.png' });
    expect(org).toContain('Acme &lt;Traders&gt;');
    expect(org).not.toContain('email-logo.png');
    expect(mailHtml({ subject: 'x', text: 'y', logoUrl: 'javascript:x' })).not.toContain('<img');
  });
});
