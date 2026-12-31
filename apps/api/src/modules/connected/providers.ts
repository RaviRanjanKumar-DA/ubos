import { isDevMode } from '../../common/env';
/** Addresses of the outside services. CONNECT_STANDIN_URL points them at a local stand-in for tests, and is ignored in production. */
const standin = () => (!isDevMode() ? undefined : process.env.CONNECT_STANDIN_URL?.replace(/\/$/, ''));

export const apiBase = () => (process.env.API_PUBLIC_URL ?? 'http://localhost:4000').replace(/\/$/, '');
export const webBase = () => (process.env.WEB_ORIGIN ?? 'http://localhost:3030').split(',')[0].replace(/\/$/, '');
export const connectCallback = (provider: string) => `${apiBase()}/connect/${provider}/callback`;

/** Meta ends each version about two years after it comes out: v25.0 on 29 July 2028. WhatsApp uses the same one. */
export const META = {
  configured: () => !!process.env.META_APP_ID && !!process.env.META_APP_SECRET,
  graph: () => (standin() ? `${standin()}/graph` : 'https://graph.facebook.com/v25.0'),
  dialog: () => (standin() ? `${standin()}/dialog` : 'https://www.facebook.com/v25.0/dialog/oauth'),
  scope: 'pages_show_list,pages_read_engagement,pages_manage_metadata,pages_manage_ads,leads_retrieval,pages_messaging,instagram_basic,instagram_manage_messages',
};

export type MailProvider = 'google' | 'microsoft';
export const MAIL: Record<MailProvider, {
  authorize: () => string; token: () => string; userinfo: () => string; api: () => string; clientId: () => string | undefined; clientSecret: () => string | undefined; scope: string; extra: Record<string, string>;
}> = {
  google: {
    authorize: () => (standin() ? `${standin()}/google/authorize` : 'https://accounts.google.com/o/oauth2/v2/auth'),
    token: () => (standin() ? `${standin()}/google/token` : 'https://oauth2.googleapis.com/token'),
    userinfo: () => (standin() ? `${standin()}/google/userinfo` : 'https://openidconnect.googleapis.com/v1/userinfo'),
    api: () => (standin() ? `${standin()}/google` : 'https://gmail.googleapis.com'),
    clientId: () => process.env.GOOGLE_CLIENT_ID, clientSecret: () => process.env.GOOGLE_CLIENT_SECRET,
    scope: 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send',
    extra: { access_type: 'offline', prompt: 'consent' },
  },
  microsoft: {
    authorize: () => (standin() ? `${standin()}/microsoft/authorize` : 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'),
    token: () => (standin() ? `${standin()}/microsoft/token` : 'https://login.microsoftonline.com/common/oauth2/v2.0/token'),
    userinfo: () => (standin() ? `${standin()}/microsoft/userinfo` : 'https://graph.microsoft.com/oidc/userinfo'),
    api: () => (standin() ? `${standin()}/microsoft` : 'https://graph.microsoft.com/v1.0'),
    clientId: () => process.env.MICROSOFT_CLIENT_ID, clientSecret: () => process.env.MICROSOFT_CLIENT_SECRET,
    scope: 'openid email offline_access https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/Mail.Send',
    extra: { prompt: 'select_account' },
  },
};
export const isMailProvider = (p: string): p is MailProvider => p === 'google' || p === 'microsoft';
export const mailConfigured = (p: MailProvider) => !!MAIL[p].clientId() && !!MAIL[p].clientSecret();

/** Calendar sync (5.16) uses the same Google and Microsoft sign-in apps as the mailbox, with calendar permission. Provider keys: gcal, mscal. */
export type CalProvider = 'gcal' | 'mscal';
export const CAL: Record<CalProvider, { base: MailProvider; scope: string; api: () => string }> = {
  gcal: { base: 'google', scope: 'openid email https://www.googleapis.com/auth/calendar.events', api: () => (standin() ? `${standin()}/gcal` : 'https://www.googleapis.com/calendar/v3') },
  mscal: { base: 'microsoft', scope: 'openid email offline_access https://graph.microsoft.com/Calendars.ReadWrite', api: () => (standin() ? `${standin()}/mscal` : 'https://graph.microsoft.com/v1.0') },
};
export const isCalProvider = (p: string): p is CalProvider => p === 'gcal' || p === 'mscal';
export const calConfigured = (p: CalProvider) => mailConfigured(CAL[p].base);

/** Calls Facebook's Graph API (or the test stand-in) with a page or user token. */
export async function graph<T>(path: string, token: string | null, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${META.graph()}${path}`, { ...init, signal: AbortSignal.timeout(15_000), headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok || body.error) throw new Error(body.error?.message ?? `Facebook answered HTTP ${res.status}`);
  return body;
}
