import { HttpException } from '../../http/exceptions';
import { publicFetch, type IntegrationConfig } from '../integration-runtime';

/**
 * Click-to-call adapters. A cloud-calling connection (Automation & Apps → Integrations, category Calling) can place a
 * call from a lead when its provider has an adapter here, or when its settings have a "Click-to-call address"
 * (any provider: the template below is filled in and sent).
 *
 * Every adapter rings the agent's own phone first and then connects the customer (the usual "click to call" of Indian
 * cloud-telephony providers). To add a provider: write one adapter and add it to DIALERS — nothing else changes.
 */
export interface DialRequest {
  /** The agent's phone, E.164 (+91…): rung first. */
  agent: string;
  /** The customer's phone, E.164. */
  customer: string;
  /** Where the provider should post call events (the connection's webhook URL), if it has one. */
  webhookUrl: string | null;
}
export interface Dialer {
  name: string;
  /** Missing settings that stop this connection from dialing, or null when it can dial. */
  missing(cfg: IntegrationConfig): string | null;
  /** Places the call; gives the provider's id for the request when it returns one that its call report repeats. */
  dial(cfg: IntegrationConfig, req: DialRequest): Promise<string | null | void>;
}

const local10 = (e164: string) => e164.replace(/^\+91/, '');
const digits = (e164: string) => e164.replace(/\D/g, '');
const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
const need = (cfg: IntegrationConfig, fields: [string, string][]) => {
  const absent = fields.filter(([k]) => !cfg.values[k]?.trim()).map(([, label]) => label);
  return absent.length ? `Add ${absent.join(', ')} in the calling integration` : null;
};

/** Sends the request and turns a refusal into a readable error (the provider's own message, shortened). */
async function send(name: string, url: string, init: RequestInit, refused = /"type"\s*:\s*"error"|"status"\s*:\s*"(error|fail)/i) {
  const res = await publicFetch(url, { ...init, signal: AbortSignal.timeout(15_000) })
    .catch((e) => { throw new HttpException({ code: 'PROVIDER_UNREACHABLE', message: `${name} could not be reached: ${e instanceof Error ? e.message : e}` }, 502); });
  const text = await res.text();
  if (!res.ok || refused.test(text)) throw new HttpException({ code: 'PROVIDER_REFUSED', message: `${name} refused the call: ${text.slice(0, 200) || `HTTP ${res.status}`}` }, 502);
  return text;
}

/** CallerDesk's id for a click-to-call request ("campid"), which it repeats in the call report. */
export function callerdeskRef(text: string): string | null {
  const id = text.match(/"camp(?:aign)?_?id"\s*:\s*"?([A-Za-z0-9_.-]{1,60})/i)?.[1];
  return id && !/^(0|null)$/i.test(id) ? id : null;
}

// ── Built-in providers ──

export const callerdesk: Dialer = {
  name: 'CallerDesk',
  missing: (cfg) => need(cfg, [['apiKey', 'the auth code'], ['callerId', 'the CallerDesk number']]),
  async dial(cfg, { agent, customer }) {
    const base = (cfg.values.apiBase || 'https://app.callerdesk.io/api').replace(/\/$/, '');
    const q = new URLSearchParams({ calling_party_a: local10(agent), calling_party_b: local10(customer), deskphone: cfg.values.callerId, authcode: cfg.values.apiKey, call_from_did: '1' });
    return callerdeskRef(await send('CallerDesk', `${base}/click_to_call_v2?${q}`, {}, /"type"\s*:\s*"error"|invalid|fail/i));
  },
};

/** Exotel "connect two numbers": rings From (agent), then To (customer), showing the ExoPhone. */
const exotel: Dialer = {
  name: 'Exotel',
  missing: (cfg) => need(cfg, [['apiKey', 'the API key'], ['apiSecret', 'the API token'], ['sid', 'the account SID'], ['callerId', 'the ExoPhone']]),
  async dial(cfg, { agent, customer, webhookUrl }) {
    const v = cfg.values;
    const host = (v.apiBase || 'https://api.exotel.com').replace(/\/$/, ''); // api.in.exotel.com for the Mumbai cluster
    const body = new URLSearchParams({ From: local10(agent), To: local10(customer), CallerId: v.callerId, ...(webhookUrl ? { StatusCallback: webhookUrl } : {}) });
    await send('Exotel', `${host}/v1/Accounts/${encodeURIComponent(v.sid)}/Calls/connect.json`, {
      method: 'POST', headers: { Authorization: basic(v.apiKey, v.apiSecret), 'Content-Type': 'application/x-www-form-urlencoded' }, body,
    });
  },
};

/** Knowlarity SuperReceptionist click-to-call. */
const knowlarity: Dialer = {
  name: 'Knowlarity',
  missing: (cfg) => need(cfg, [['apiKey', 'the x-api-key'], ['apiSecret', 'the authorization token'], ['callerId', 'the SR number']]),
  async dial(cfg, { agent, customer }) {
    const v = cfg.values;
    const base = (v.apiBase || 'https://kpi.knowlarity.com/Basic/v1/account').replace(/\/$/, '');
    await send('Knowlarity', `${base}/call/makecall`, {
      method: 'POST', headers: { 'x-api-key': v.apiKey, Authorization: v.apiSecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ k_number: v.callerId, agent_number: agent, customer_number: customer }),
    });
  },
};

/**
 * Twilio: calls the agent from the Twilio number; when the agent answers, Twilio dials the customer.
 * "API key" is the Account SID (AC…) with the Auth token as "API secret" — or an API key SID (SK…) with its secret,
 * plus the Account SID.
 */
const twilio: Dialer = {
  name: 'Twilio',
  missing: (cfg) => need(cfg, [['apiKey', 'the Account SID (or API key SID)'], ['apiSecret', 'the Auth token (or API key secret)'], ['callerId', 'the Twilio number']])
    ?? (!/^AC/i.test(cfg.values.apiKey) && !cfg.values.accountSid ? 'Add the Account SID (AC…) in the Twilio integration' : null),
  async dial(cfg, { agent, customer, webhookUrl }) {
    const v = cfg.values;
    const account = /^AC/i.test(v.apiKey) ? v.apiKey : v.accountSid;
    const from = `+${digits(v.callerId)}`; // digits only: it also goes into the TwiML
    const twiml = `<Response><Dial callerId="${from}">${customer}</Dial></Response>`;
    const body = new URLSearchParams({ To: agent, From: from, Twiml: twiml });
    if (webhookUrl) { body.set('StatusCallback', webhookUrl); body.append('StatusCallbackEvent', 'completed'); }
    await send('Twilio', `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account)}/Calls.json`, {
      method: 'POST', headers: { Authorization: basic(v.apiKey, v.apiSecret), 'Content-Type': 'application/x-www-form-urlencoded' }, body,
    });
  },
};

// ── Any provider: a template in the connection's settings ──

const PLACEHOLDERS = /\{(agent|agent10|customer|customer10|callerid|key|secret|sid|webhook)\}/g;
function fill(template: string, cfg: IntegrationConfig, r: DialRequest, enc: (s: string) => string) {
  const v = cfg.values;
  const values: Record<string, string> = {
    agent: r.agent, agent10: local10(r.agent), customer: r.customer, customer10: local10(r.customer),
    callerid: v.callerId ?? '', key: v.apiKey ?? '', secret: v.apiSecret ?? '', sid: v.sid ?? v.accountSid ?? '', webhook: r.webhookUrl ?? '',
  };
  return template.replace(PLACEHOLDERS, (_, k: string) => enc(values[k]));
}
const jsonEnc = (s: string) => JSON.stringify(s).slice(1, -1);

/**
 * Settings: dialUrl (required), dialMethod (GET / POST, default GET with a template URL and POST with a body),
 * dialBody (JSON or form text), dialAuthHeader ("Header-Name: value", both with placeholders).
 */
export const templateDialer: Dialer = {
  name: 'Click-to-call address',
  missing: (cfg) => (cfg.values.dialUrl?.trim() ? null : 'Add the click-to-call address in the calling integration'),
  async dial(cfg, r) {
    const v = cfg.values;
    const url = fill(v.dialUrl.trim(), cfg, r, encodeURIComponent);
    const body = v.dialBody?.trim() ? fill(v.dialBody.trim(), cfg, r, /^[[{]/.test(v.dialBody.trim()) ? jsonEnc : encodeURIComponent) : undefined;
    const method = (v.dialMethod || (body ? 'POST' : 'GET')).toUpperCase() === 'POST' ? 'POST' : 'GET';
    const headers: Record<string, string> = {};
    if (body) headers['Content-Type'] = /^[[{]/.test(body) ? 'application/json' : 'application/x-www-form-urlencoded';
    const auth = v.dialAuthHeader?.trim() ? fill(v.dialAuthHeader.trim(), cfg, r, (s) => s) : '';
    const i = auth.indexOf(':');
    if (i > 0) headers[auth.slice(0, i).trim()] = auth.slice(i + 1).trim();
    await send(cfg.values.providerName || 'The calling provider', url, { method, headers, body: method === 'POST' ? body : undefined });
  },
};

export const DIALERS: Record<string, Dialer> = { callerdesk, exotel, knowlarity, twilio };

/** The adapter for a connection: its click-to-call address when set (overrides the built-in one), else the built-in one. */
export function dialerFor(key: string, cfg: IntegrationConfig): Dialer | null {
  if (cfg.values.dialUrl?.trim()) return templateDialer;
  return DIALERS[key] ?? null;
}
