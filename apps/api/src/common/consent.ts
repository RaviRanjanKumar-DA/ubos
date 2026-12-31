import type { Tx } from '@ubos/database';
import { tenantId } from './context';

export const CONSENT_CHANNELS = ['processing', 'marketing', 'whatsapp', 'sms', 'email', 'call'] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];

/**
 * Records a consent event (DPDP Act). For WhatsApp, SMS and email it also keeps the existing opt-out flags in step,
 * so withdrawing consent stops messages on that channel at once.
 */
export async function recordConsent(tx: Tx, c: { customerId: string; channel: ConsentChannel; granted: boolean; source: string; purpose?: string | null; noticeVersion?: number | null; ip?: string | null; userAgent?: string | null; byUserId?: string | null; note?: string | null; syncFlags?: boolean }) {
  await tx.customerConsent.create({ data: { tenantId: tenantId(), customerId: c.customerId, channel: c.channel, granted: c.granted, source: c.source, purpose: c.purpose ?? null, noticeVersion: c.noticeVersion ?? null, ip: c.ip ?? null, userAgent: c.userAgent?.slice(0, 300) ?? null, byUserId: c.byUserId ?? null, note: c.note ?? null } });
  if (c.syncFlags === false) return;
  const flag = c.channel === 'whatsapp' ? 'whatsappOptOut' : c.channel === 'sms' ? 'smsOptOut' : c.channel === 'email' ? 'emailOptOut' : null;
  if (!flag) return;
  const who = await tx.customer.update({ where: { id: c.customerId }, data: { [flag]: !c.granted }, select: { mobile: true, email: true } });
  // They agreed again: a stop remembered for their number or address (8.40) no longer counts.
  const address = c.channel === 'email' ? who.email?.toLowerCase() : c.channel === 'whatsapp' ? who.mobile?.replace(/\D/g, '') : who.mobile;
  if (c.granted && address) await tx.messageOptOut.deleteMany({ where: { channel: c.channel, address } });
}

/** The latest consent per channel for a customer (undefined = never recorded). */
export async function currentConsent(tx: Tx, customerId: string) {
  const rows = await tx.customerConsent.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' } });
  const out: Partial<Record<ConsentChannel, { granted: boolean; at: Date; source: string }>> = {};
  for (const r of rows) if (!out[r.channel as ConsentChannel]) out[r.channel as ConsentChannel] = { granted: r.granted, at: r.createdAt, source: r.source };
  return { current: out, history: rows };
}

export async function privacySettings(tx: Tx) {
  return (await tx.privacySetting.findUnique({ where: { tenantId: tenantId() } })) ?? { id: null, tenantId: tenantId(), noticeText: null, noticeUrl: null, noticeVersion: 1, noticeUpdatedAt: null, grievanceName: null, grievanceEmail: null, grievancePhone: null, requireFormConsent: false, responseDays: 30, updatedAt: null };
}
