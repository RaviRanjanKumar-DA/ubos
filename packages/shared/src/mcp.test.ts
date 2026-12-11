import { describe, expect, it } from 'vitest';
import { decodeMcpHeader, isMetadataClientId, parseScopes, validRedirectUri } from './mcp';

describe('mcp helpers', () => {
  it('reads scopes', () => {
    expect(parseScopes('')).toEqual(['ubos.read']);
    expect(parseScopes('ubos.write')?.sort()).toEqual(['ubos.read', 'ubos.write']);
    expect(parseScopes('ubos.read offline_access')).toEqual(['ubos.read']);
    expect(parseScopes('admin')).toBeNull();
  });
  it('accepts only safe redirect addresses', () => {
    expect(validRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(validRedirectUri('http://localhost:6274/callback')).toBe(true);
    expect(validRedirectUri('http://127.0.0.1:33418/cb')).toBe(true);
    expect(validRedirectUri('http://evil.com/cb')).toBe(false);
    expect(validRedirectUri('javascript:alert(1)')).toBe(false);
    expect(validRedirectUri('myapp://cb')).toBe(false);
    expect(validRedirectUri('https://x.com/cb#frag')).toBe(false);
    expect(validRedirectUri('https://u:p@x.com/cb')).toBe(false);
  });
  it('decodes header values', () => {
    expect(decodeMcpHeader('search_leads')).toBe('search_leads');
    expect(decodeMcpHeader('=?base64?SGVsbG8sIOS4lueVjA==?=')).toBe('Hello, 世界');
  });
  it('spots metadata client ids', () => {
    expect(isMetadataClientId('https://claude.ai/oauth/claude-code-client-metadata')).toBe(true);
    expect(isMetadataClientId('abc123')).toBe(false);
    expect(isMetadataClientId('http://x.com/m')).toBe(false);
  });
});
