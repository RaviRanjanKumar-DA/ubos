/**
 * Settings → Connections in the Platform Console: what this server is connected to, what each connection opens for
 * customers, and what is still missing. Pure: facts in, a list out. It names settings, never their values.
 */
export type ConnectionState = 'on' | 'missing' | 'optional';
export interface Connection {
  key: string; title: string; state: ConnectionState; /** What works with it, or what does not without it. */ opens: string;
  /** Names of the server settings that are empty. */ missing: string[];
  /** Addresses to copy into the other company's app. */ addresses?: { label: string; url: string }[];
  /** The console page where it is set, when it is not a server setting. */ page?: string;
}
export interface ConnectionFacts {
  env: Record<string, string | undefined>;
  payment: boolean; push: boolean; calling: boolean; sales: boolean; legal: boolean;
  /** Where each part of UBOS is open. */ parts?: { label: string; url: string }[];
}

export function connectionChecks({ env, ...facts }: ConnectionFacts): Connection[] {
  const api = (env.API_PUBLIC_URL ?? '').replace(/\/$/, '');
  const back = (provider: string) => ({ label: 'Redirect address', url: `${api}/connect/${provider}/callback` });
  const signIn = (provider: string) => ({ label: 'Redirect address for sign-in', url: `${api}/oauth/${provider}/callback` });
  const empty = (...names: string[]) => names.filter((n) => !env[n]?.trim());
  const server = (key: string, title: string, opens: string, names: string[], more: { optional?: true; addresses?: Connection['addresses'] } = {}): Connection => {
    const missing = empty(...names);
    return { key, title, opens, missing, state: !missing.length ? 'on' : more.optional ? 'optional' : 'missing', ...(more.addresses && api ? { addresses: more.addresses } : {}) };
  };
  const page = (key: string, title: string, opens: string, on: boolean, href: string, optional = false): Connection => ({ key, title, opens, missing: [], state: on ? 'on' : optional ? 'optional' : 'missing', page: href });
  return [
    server('addresses', 'Public addresses', 'Links in emails, webhooks and sign-in with other companies.', ['WEB_ORIGIN', 'API_PUBLIC_URL'], { addresses: facts.parts }),
    server('email', 'Sending email', 'Sign-in codes, bills, reminders, invitations and alerts.', ['SMTP_HOST', 'MAIL_FROM']),
    page('payment', 'Online payment', 'Customers pay for their UBOS licence by themselves.', facts.payment, '#/settings/payment'),
    page('legal', 'Legal pages', 'Your company details on the terms, privacy and refund pages. Payment companies, Meta and Google ask for them.', facts.legal, '#/settings/legal'),
    server('google', 'Google', 'Sign-in with Google, Gmail, Google Calendar and Meet, and reading Google reviews.', ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'], { addresses: [signIn('google'), back('google')] }),
    server('microsoft', 'Microsoft', 'Sign-in with Microsoft, Outlook mail, calendar and Teams.', ['MICROSOFT_CLIENT_ID', 'MICROSOFT_CLIENT_SECRET'], { addresses: [signIn('microsoft'), back('microsoft')] }),
    server('meta', 'Facebook and Instagram', 'Leads from Facebook and Instagram ads, Messenger and Instagram chats, and planned posts.', ['META_APP_ID', 'META_APP_SECRET', 'META_VERIFY_TOKEN'], { addresses: [back('facebook'), { label: 'Webhook address', url: `${api}/connect/meta/webhook` }] }),
    server('linkedin', 'LinkedIn', 'Planned posts on LinkedIn.', ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'], { addresses: [back('linkedin')] }),
    server('zoho', 'Zoho Books', 'Customers send their bills and expenses to Zoho Books. Tally needs nothing here.', ['ZOHO_CLIENT_ID', 'ZOHO_CLIENT_SECRET']),
    page('push', 'Phone notifications', 'The Android app hears about a new lead or call at once, not after up to 15 minutes.', facts.push, '#/settings/push'),
    page('calling', 'UBOS Calling', 'Customers call through your CallerDesk partner account. They can also use their own.', facts.calling, '#/settings/calling', true),
    page('sales', 'Your own CRM', 'Website sign-ups also become leads in your own organization.', facts.sales, '#/leads/crm', true),
    server('turnstile', 'Extra protection from robots', 'A Cloudflare check on sign-up and public forms. The built-in protection works without it.', ['TURNSTILE_SECRET_KEY'], { optional: true }),
    server('gst_lookup', 'Company name from a GST number', 'The buyer’s company details fill in by themselves. Needs a paid lookup service.', ['GST_LOOKUP_URL', 'GST_LOOKUP_KEY'], { optional: true }),
  ];
}
