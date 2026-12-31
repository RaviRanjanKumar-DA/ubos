/**
 * Server settings the owner may enter in the Platform Console (Settings → Connections) instead of on the server. Only
 * these names: never the database, the sign-in secrets or the encryption key. A value saved there wins over the server's.
 */
export interface ConnectionField { name: string; label: string; secret?: true; /** What it must look like. */ match?: RegExp; wrong?: string; hint?: string; optional?: true }

const ID = /^[\w.@:/-]{3,300}$/, SECRET = /^[\x21-\x7e]{6,500}$/;
const id = (name: string, label: string, hint?: string): ConnectionField => ({ name, label, match: ID, wrong: `${label} has letters, digits and . - _ only`, ...(hint ? { hint } : {}) });
const secret = (name: string, label: string, hint?: string): ConnectionField => ({ name, label, secret: true, match: SECRET, wrong: `${label} is not complete, or has spaces in it`, ...(hint ? { hint } : {}) });

export const CONNECTION_FIELDS: Record<string, readonly ConnectionField[]> = {
  email: [
    { name: 'SMTP_HOST', label: 'Mail server', match: /^[a-z0-9]([a-z0-9.-]{0,250}[a-z0-9])?$/i, wrong: 'Enter only the server name, like mail.example.com' },
    { name: 'SMTP_PORT', label: 'Port', match: /^(25|465|587|1025|2525)$/, wrong: 'The port is 465, 587, 2525 or 25', hint: '465 with SSL, 587 without' },
    { name: 'SMTP_SECURE', label: 'SSL from the start', match: /^(true|false)$/, wrong: 'Enter true (port 465) or false', hint: 'true for port 465, otherwise false' },
    { name: 'SMTP_USER', label: 'User name', match: /^[\x21-\x7e]{1,200}$/, wrong: 'The user name has no spaces', optional: true },
    { name: 'SMTP_PASS', label: 'Password', secret: true, match: /^[\x20-\x7e]{1,300}$/, wrong: 'This password cannot be used', optional: true },
    { name: 'MAIL_FROM', label: 'Sender', match: /^[^<>"\r\n]{0,80}<[^\s<>@"]+@[^\s<>@"]+\.[^\s<>@"]+>$/, wrong: 'Write it like: UBOS <no-reply@example.com>', hint: 'UBOS <no-reply@example.com>' },
  ],
  google: [id('GOOGLE_CLIENT_ID', 'Client ID', 'Ends with .apps.googleusercontent.com'), secret('GOOGLE_CLIENT_SECRET', 'Client secret')],
  microsoft: [id('MICROSOFT_CLIENT_ID', 'Application (client) ID'), secret('MICROSOFT_CLIENT_SECRET', 'Client secret', 'The value, not the secret ID')],
  meta: [id('META_APP_ID', 'App ID'), secret('META_APP_SECRET', 'App secret'), secret('META_VERIFY_TOKEN', 'Verify token', 'Any long random text; type the same at Meta')],
  linkedin: [id('LINKEDIN_CLIENT_ID', 'Client ID'), secret('LINKEDIN_CLIENT_SECRET', 'Client secret')],
  zoho: [id('ZOHO_CLIENT_ID', 'Client ID'), secret('ZOHO_CLIENT_SECRET', 'Client secret')],
};
export const CONNECTION_KEY_NAMES = new Set(Object.values(CONNECTION_FIELDS).flatMap((f) => f.map((x) => x.name)));
