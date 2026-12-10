// Slack and Microsoft Teams (6.7): alerts to channels and the /ubos command. Pure helpers shared by API and web.

export const CHAT_PROVIDERS = { slack: 'Slack', teams: 'Microsoft Teams' } as const;
export type ChatProvider = keyof typeof CHAT_PROVIDERS;

/** Events a channel can be told about (a subset of the webhook events, plus ticket ones). */
export const CHAT_EVENTS = {
  'lead.created': 'New lead',
  'lead.updated': 'Repeat enquiry on an open lead',
  'lead.stage_changed': 'Lead moved to another stage',
  'lead.won': 'Lead won',
  'lead.lost': 'Lead lost',
  'quote.accepted': 'Quote accepted',
  'payment.received': 'Payment recorded',
  'contract.signed': 'Contract signed',
  'process.completed': 'After-sale process completed',
  'whatsapp.received': 'WhatsApp message received',
  'call.logged': 'Call logged',
  'record.created': 'Custom module record added',
} as const;
export type ChatEvent = keyof typeof CHAT_EVENTS;

/**
 * Only the providers' own webhook hosts are accepted, so a channel address cannot be pointed at another server:
 * Slack incoming webhooks / workflow triggers, and Teams Workflows (Power Automate) or legacy connector URLs.
 */
export function validChatWebhook(provider: ChatProvider, raw: string, standin?: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (standin && raw.startsWith(`${standin.replace(/\/$/, '')}/`)) return true;
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const h = u.hostname.toLowerCase();
  if (provider === 'slack') return h === 'hooks.slack.com' && /^\/(services|workflows|triggers)\/[A-Za-z0-9/_-]{8,}$/.test(u.pathname);
  return (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.logic\.azure\.com$/.test(h) || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.powerplatform\.com$/.test(h) || /^[a-z0-9-]+\.webhook\.office\.com$/.test(h)) && u.pathname.length > 8;
}

/** Text from people (lead names, remarks) cannot ping @channel or make links in Slack. */
export function slackEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Text from people cannot add Markdown (links, bold) or HTML in a Teams card. */
export function teamsEscape(s: string): string {
  return s.replace(/[<>]/g, '').replace(/([\\`*_{}[\]()#+\-!|~])/g, '\\$1');
}

export type ChatCommand =
  | { kind: 'help' } | { kind: 'link'; code: string } | { kind: 'unlink' } | { kind: 'tasks' }
  | { kind: 'lead'; query: string } | { kind: 'ticket'; number: number };

/** "/ubos <text>": help, link CODE, unlink, tasks, ticket 12, or a lead search (name, mobile, email or lead code). */
export function parseChatCommand(raw: string): ChatCommand {
  const text = raw.replace(/<at>[^<]*<\/at>/gi, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  const [head = '', ...rest] = text.split(' ');
  const arg = rest.join(' ').trim();
  switch (head.toLowerCase()) {
    case '': case 'help': case '?': return { kind: 'help' };
    case 'link': return { kind: 'link', code: arg.replace(/[^A-Za-z0-9]/g, '').toUpperCase() };
    case 'unlink': return { kind: 'unlink' };
    case 'tasks': case 'today': return { kind: 'tasks' };
    case 'ticket': { const n = Number(arg.replace(/^#/, '')); return Number.isInteger(n) && n > 0 ? { kind: 'ticket', number: n } : { kind: 'help' }; }
    case 'lead': case 'find': return arg.length >= 2 ? { kind: 'lead', query: arg } : { kind: 'help' };
    default: return text.length >= 2 ? { kind: 'lead', query: text } : { kind: 'help' };
  }
}

export const CHAT_HELP = [
  '/ubos <name, mobile, email or customer code> – find leads you can see',
  '/ubos tasks – your tasks due today and overdue',
  '/ubos ticket 12 – a support ticket',
  '/ubos link CODE – link your account (get the code in UBOS → My Security)',
  '/ubos unlink – stop using UBOS from here',
];

/** A one-time code a person types in Slack or Teams to link their account: 8 letters/digits, no look-alikes. */
export const LINK_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const validLinkCode = (c: string) => c.length === 8 && [...c].every((ch) => LINK_CODE_ALPHABET.includes(ch));
