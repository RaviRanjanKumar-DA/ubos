// Messenger and Instagram chats in the inbox.
import { normalizeMobile } from './phone';

export const SOCIAL_CHANNELS = { messenger: 'Facebook Messenger', instagram: 'Instagram' } as const;
export type SocialChannel = keyof typeof SOCIAL_CHANNELS;
export const INBOX_CHANNELS = { whatsapp: 'WhatsApp', messenger: 'Messenger', instagram: 'Instagram', webchat: 'Website chat' } as const;

/** Meta's rule: free replies for 24 hours after the customer's last message; a person may answer up to 7 days with the "human agent" tag. */
export function socialReplyMode(lastInboundAt: Date | null, now = Date.now()): 'response' | 'human_agent' | 'closed' {
  if (!lastInboundAt) return 'closed';
  const age = now - lastInboundAt.getTime();
  return age < 24 * 3600_000 ? 'response' : age < 7 * 24 * 3600_000 ? 'human_agent' : 'closed';
}

/** A mobile number or email the customer typed in a chat (so the chat can become a lead). */
export function contactInText(text: string | null | undefined): { mobile: string | null; email: string | null } {
  const t = text ?? '';
  const email = t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)?.[0]?.toLowerCase() ?? null;
  let mobile: string | null = null;
  for (const m of t.matchAll(/(\+?\d[\d\s-]{8,16}\d)/g)) {
    const n = normalizeMobile(m[1].replace(/[\s-]/g, ''));
    if (n && (!n.startsWith('+91') || /^\+91[6-9]\d{9}$/.test(n))) { mobile = n; break; }
  }
  return { mobile, email };
}
