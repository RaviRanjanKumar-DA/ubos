import { describe, expect, it } from 'vitest';
import { apiUrlFor, isLanOrigin, isPrivateHost } from './net';

describe('isPrivateHost', () => {
  it('accepts this computer and home / office / hotspot addresses, refuses public ones', () => {
    for (const h of ['localhost', '127.0.0.1', '[::1]', '192.168.0.114', '10.12.3.4', '172.16.0.9', '172.31.255.1', '169.254.3.3']) expect(isPrivateHost(h)).toBe(true);
    for (const h of ['8.8.8.8', '172.32.0.1', '172.15.9.9', '192.169.0.1', 'example.com', '192.168.0.300', '192.168.0.1.evil.com']) expect(isPrivateHost(h)).toBe(false);
  });
});

describe('isLanOrigin', () => {
  const ports = ['3030'];
  it('allows the web app on any private address, only on its own port', () => {
    expect(isLanOrigin('http://192.168.0.114:3030', ports)).toBe(true);
    expect(isLanOrigin('http://10.0.0.5:3030', ports)).toBe(true);
    expect(isLanOrigin('http://192.168.43.20:3030', ports)).toBe(true);
    expect(isLanOrigin('http://192.168.0.114:8080', ports)).toBe(false);
    expect(isLanOrigin('http://192.168.0.114', ports)).toBe(false);
  });
  it('refuses public sites and odd schemes', () => {
    expect(isLanOrigin('http://evil.com:3030', ports)).toBe(false);
    expect(isLanOrigin('http://8.8.8.8:3030', ports)).toBe(false);
    expect(isLanOrigin('file://192.168.0.5:3030', ports)).toBe(false);
    expect(isLanOrigin('null', ports)).toBe(false);
  });
});

describe('apiUrlFor', () => {
  it('swaps localhost for the address the page was opened from', () => {
    expect(apiUrlFor('http://localhost:4000', '192.168.0.114')).toBe('http://192.168.0.114:4000');
    expect(apiUrlFor('http://127.0.0.1:4000', '10.1.2.3')).toBe('http://10.1.2.3:4000');
  });
  it('keeps the configured address on this computer, for real domains and for public hosts', () => {
    expect(apiUrlFor('http://localhost:4000', 'localhost')).toBe('http://localhost:4000');
    expect(apiUrlFor('http://localhost:4000', null)).toBe('http://localhost:4000');
    expect(apiUrlFor('https://api.example.com', '192.168.0.114')).toBe('https://api.example.com');
    expect(apiUrlFor('http://localhost:4000', 'app.example.com')).toBe('http://localhost:4000');
    expect(apiUrlFor('not a url', '192.168.0.114')).toBe('not a url');
  });
});
