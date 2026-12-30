import { BadRequestException } from '../../http/exceptions';
import { z } from 'zod';
import type { Prisma, Tx } from '@ubos/database';
import { BULK_LIMITS, fillOne, istToday, istClock, nextClass, normalizeMobile, pickTemplateVersion, waCannotSend, waNeeds, type BulkChannel, type BulkLeft, type PermissionKey, type WaExtras } from '@ubos/shared';
import { auth, ctx } from '../../common/context';
import { listWhere } from '../../common/lead-filter';
import { leadValues } from '../../common/message-values';
import { customerScope, scopeFilter } from '../../common/scope';
import { toWaId, type MessageTemplate } from '../whatsapp/whatsapp.service';

const id = z.string().uuid();
/** Who gets a bulk message. The people are looked up when it goes out, so a repeating message always reaches today's list. */
export const Audience = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('leads'), listId: id.optional(), leadIds: z.array(id).max(1000).optional(), openOnly: z.boolean().default(true) }),
  z.object({ kind: z.literal('customers'), packageId: id.optional(), boughtDays: z.number().int().min(1).max(3650).optional(), when: z.enum(['within', 'before']).default('within') }),
  z.object({ kind: z.literal('batch'), batchIds: z.array(id).min(1).max(20), who: z.enum(['students', 'parents', 'both']).default('students') }),
  z.object({ kind: z.literal('event'), eventId: id, who: z.enum(['confirmed', 'unpaid', 'came', 'missed']).default('confirmed') }),
  z.object({ kind: z.literal('numbers'), agreed: z.boolean().default(false) }),
]);
export type Audience = z.infer<typeof Audience>;
/** The permission for sending to many people on a channel. */
export const bulkPerm = (channel: string): PermissionKey => (channel === 'whatsapp' ? 'crm.whatsapp.broadcast' : 'crm.message.manage');

export interface Person { leadId: string | null; customerId: string | null; name: string | null; address: string; data: { v: Record<string, string>; t?: string } }
interface Found { leadId: string | null; customerId: string | null; name: string | null; mobile: string | null; email: string | null; language: string | null; optOut: boolean; values: Record<string, string> }
export interface Bulk { id: string; workspaceId: string; channel: string; purpose: string; templateId: string | null; fill: string[]; subject: string | null; body: string | null; audience: Prisma.JsonValue; skipDays: number }

const day = (d: Date) => d.toISOString().slice(0, 10);
const niceDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' });
const niceTime = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
const chunks = <T>(list: T[], n = 5000) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

/** Blanks typed straight into an email: {{first_name}}, {{col:due_date}} … */
const TYPED = /\{\{\s*([a-z]+(?:_[a-z]+)*|cf:[a-z][a-z0-9_]*|col:[a-z0-9_]{1,40})\s*\}\}/g;
export const typedBlanks = (text: string) => [...new Set([...text.matchAll(TYPED)].map((m) => m[1]))];
export const fillTyped = (text: string, values: Record<string, string>) => text.replace(TYPED, (_, k: string) => fillOne(k, values));

/** The template as it goes out this time: its own fills, or the ones chosen for this message. */
export const asSent = <T extends MessageTemplate>(t: T, fill: string[]): T => (fill.length && fill.length === t.variables.length ? { ...t, variables: fill } : t);
/** Every value the message needs. */
export function needsOf(b: Pick<Bulk, 'subject' | 'body' | 'fill'>, t: MessageTemplate | null) {
  if (!t) return typedBlanks(`${b.subject ?? ''} ${b.body ?? ''}`);
  const s = asSent(t, b.fill);
  return t.channel === 'whatsapp' ? waNeeds({ variables: s.variables, extras: s.extras as unknown as WaExtras }) : s.variables;
}

const with91 = (channel: BulkChannel, f: Found) => (channel === 'email' ? f.email?.trim().toLowerCase() || null : f.mobile ? normalizeMobile(f.mobile) : null);

/** Looks the people up with the permissions of the person in context, in the message's business line. */
async function lookUp(tx: Tx, b: Bulk, a: Audience): Promise<Found[]> {
  const perm = bulkPerm(b.channel);
  const channel = b.channel as BulkChannel;
  const max = BULK_LIMITS.people;
  const tooMany = () => new BadRequestException({ code: 'TOO_MANY', message: `One message can go to at most ${max.toLocaleString('en-IN')} people. Choose a smaller group.` });
  const business = ctx().tenant?.name ?? '';
  const flag = (c: { whatsappOptOut: boolean; smsOptOut: boolean; emailOptOut: boolean }) => (channel === 'whatsapp' ? c.whatsappOptOut : channel === 'sms' ? c.smsOptOut : c.emailOptOut);
  const owners = async (ids: (string | null)[]) => new Map((await tx.user.findMany({ where: { id: { in: [...new Set(ids.filter(Boolean) as string[])] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  type LeadRow = Prisma.LeadGetPayload<{ include: { customer: true } }>;
  const fromLeads = async (rows: LeadRow[]): Promise<Found[]> => {
    const names = await owners(rows.map((l) => l.ownerId));
    return rows.map((l) => ({ leadId: l.id, customerId: l.customerId, name: l.customer.name, mobile: l.customer.mobile, email: l.customer.email, language: l.customer.language, optOut: flag(l.customer), values: leadValues(l, names.get(l.ownerId ?? '') ?? null, business) }));
  };
  const real = { mergedIntoId: null, erasedAt: null, isWalkIn: false } as const;

  if (a.kind === 'leads') {
    const pick = a.leadIds?.length ? { id: { in: a.leadIds } } : a.listId ? await listWhere(tx, a.listId, perm) : {};
    const done = a.openOnly && !a.leadIds?.length ? (await tx.leadStage.findMany({ where: { OR: [{ isWon: true }, { isLost: true }], pipeline: { workspaceId: b.workspaceId } }, select: { id: true } })).map((s) => s.id) : [];
    const rows = await tx.lead.findMany({ where: { AND: [await scopeFilter(tx, perm), pick, { customer: real }, ...(done.length ? [{ stageId: { notIn: done } }] : [])] }, include: { customer: true }, orderBy: { createdAt: 'desc' }, take: max + 1 });
    if (rows.length > max) throw tooMany();
    return fromLeads(rows);
  }

  if (a.kind === 'customers') {
    const won = (await tx.leadStage.findMany({ where: { isWon: true, pipeline: { workspaceId: b.workspaceId } }, select: { id: true } })).map((s) => s.id);
    const since = a.boughtDays ? new Date(Date.now() - a.boughtDays * 86_400_000) : null;
    const bill: Prisma.InvoiceWhereInput = { workspaceId: b.workspaceId, status: 'issued' };
    const product = a.packageId ? await tx.package.findFirst({ where: { id: a.packageId, workspaceId: b.workspaceId }, select: { id: true, name: true } }) : null;
    if (a.packageId && !product) throw new BadRequestException({ code: 'PACKAGE_NOT_FOUND', message: 'This product was not found' });
    // Bills carry the product's name, access and packages carry the product itself.
    const bought: Prisma.CustomerWhereInput = product ? { OR: [{ packages: { some: { packageId: product.id } } }, { accessGrants: { some: { packageId: product.id } } }, { invoices: { some: { ...bill, items: { some: { description: { startsWith: product.name, mode: 'insensitive' } } } } } }] }
      : { OR: [{ leads: { some: { workspaceId: b.workspaceId, stageId: { in: won }, deletedAt: null } } }, { invoices: { some: bill } }, { packages: { some: { package: { workspaceId: b.workspaceId } } } }] };
    const recent: Prisma.CustomerWhereInput = since ? { OR: [{ invoices: { some: { ...bill, issuedAt: { gte: since } } } }, { packages: { some: { soldAt: { gte: since } } } }, { leads: { some: { workspaceId: b.workspaceId, stageId: { in: won }, stageChangedAt: { gte: since }, deletedAt: null } } }] } : {};
    const rows = await tx.customer.findMany({ where: { AND: [await customerScope(tx, perm), real, bought, ...(since ? [a.when === 'before' ? { NOT: recent } : recent] : [])] }, orderBy: { createdAt: 'desc' }, take: max + 1 });
    if (rows.length > max) throw tooMany();
    // Their newest lead that this person may see: for the contact person, custom fields and the chat.
    const leads = new Map<string, LeadRow>();
    const scope = await scopeFilter(tx, perm);
    for (const part of chunks(rows.map((r) => r.id))) for (const l of await tx.lead.findMany({ where: { AND: [scope, { customerId: { in: part } }] }, include: { customer: true }, orderBy: { createdAt: 'asc' } })) leads.set(l.customerId, l);
    const withLead = new Map((await fromLeads([...leads.values()])).map((f) => [f.customerId, f]));
    return rows.map((c) => withLead.get(c.id) ?? { leadId: null, customerId: c.id, name: c.name, mobile: c.mobile, email: c.email, language: c.language, optOut: flag(c), values: { name: c.name, mobile: c.mobile ?? '', city: c.city ?? '', business } });
  }

  if (a.kind === 'batch') {
    // Batches have a permission of their own; seeing the students needs it too.
    if (!auth().permissions['events.manage'] || !auth().features.has('svc.batches')) throw new BadRequestException({ code: 'NO_BATCHES', message: 'You need the permission to manage batches for this' });
    const batches = await tx.batch.findMany({ where: { id: { in: a.batchIds }, workspaceId: b.workspaceId }, include: { students: { where: { leftOn: null } } } });
    if (batches.length !== new Set(a.batchIds).size) throw new BadRequestException({ code: 'BATCH_NOT_FOUND', message: 'A chosen batch was not found' });
    const ids = [...new Set(batches.flatMap((x) => x.students.map((s) => s.customerId)))];
    const customers = new Map((await tx.customer.findMany({ where: { id: { in: ids }, ...real } })).map((c) => [c.id, c]));
    const parents = a.who === 'students' ? new Map() : new Map((await tx.studentParent.findMany({ where: { customerId: { in: ids } } })).map((p) => [p.customerId, p]));
    const now = istClock(new Date());
    const out: Found[] = [];
    for (const x of batches) {
      const t = { days: x.days, startsOn: day(x.startsOn), endsOn: x.endsOn ? day(x.endsOn) : null };
      // Today's class counts until it starts.
      const later = x.startTime && now.minutes >= Number(x.startTime.slice(0, 2)) * 60 + Number(x.startTime.slice(3, 5));
      const next = nextClass(t, later ? day(new Date(Date.parse(`${istToday()}T00:00:00Z`) + 86_400_000)) : istToday());
      const values = { batch: x.name, class_day: next ? niceDay(next) : '', class_time: x.startTime ? niceTime(x.startTime) : '', business };
      for (const s of x.students) {
        const c = customers.get(s.customerId);
        if (!c) continue;
        const own = { ...values, name: c.name };
        if (a.who !== 'parents') out.push({ leadId: s.leadId, customerId: c.id, name: c.name, mobile: c.mobile, email: c.email, language: c.language, optOut: flag(c), values: own });
        const p = parents.get(s.customerId) as { name: string; mobile: string | null; email: string | null; canMessage: boolean } | undefined;
        // A parent is not the customer: their message must not land on the student's record.
        if (a.who !== 'students' && p) out.push({ leadId: null, customerId: null, name: p.name, mobile: p.mobile, email: p.email, language: c.language, optOut: !p.canMessage, values: own });
      }
    }
    return out;
  }

  if (a.kind === 'event') {
    if (!auth().permissions['events.manage'] || !auth().features.has('module.events')) throw new BadRequestException({ code: 'NO_EVENTS', message: 'You need the permission to manage events for this' });
    const e = await tx.event.findFirst({ where: { id: a.eventId, workspaceId: b.workspaceId } });
    if (!e) throw new BadRequestException({ code: 'EVENT_NOT_FOUND', message: 'This event was not found' });
    const who: Prisma.EventRegistrationWhereInput = a.who === 'unpaid' ? { status: 'pending' } : { status: 'confirmed', ...(a.who === 'came' ? { checkedInAt: { not: null } } : a.who === 'missed' ? { checkedInAt: null } : {}) };
    const regs = await tx.eventRegistration.findMany({ where: { eventId: e.id, ...who }, take: max + 1 });
    if (regs.length > max) throw tooMany();
    const clock = istClock(e.startsAt);
    const hm = `${String(Math.floor(clock.minutes / 60)).padStart(2, '0')}:${String(clock.minutes % 60).padStart(2, '0')}`;
    // The joining link is for confirmed people only.
    const values = { event: e.title, event_day: niceDay(clock.day), event_time: niceTime(hm), event_link: a.who === 'unpaid' ? '' : (e.mode === 'online' ? e.joinUrl : e.venue) ?? '', business };
    return regs.map((r) => ({ leadId: null, customerId: null, name: r.name, mobile: r.mobile, email: r.email, language: null, optOut: false, values: { ...values, name: r.name, mobile: r.mobile ?? '' } }));
  }

  // The list was read and checked when it was uploaded; it waits as "listed" people of this message.
  const rows = await tx.bulkMessageRecipient.findMany({ where: { bulkId: b.id, status: 'listed' }, take: max });
  return rows.map((r) => ({ leadId: null, customerId: null, name: r.name, mobile: channel === 'email' ? null : r.address, email: channel === 'email' ? r.address : null, language: null, optOut: false, values: { ...((r.data as { v?: Record<string, string> }).v ?? {}), name: r.name ?? '', mobile: channel === 'email' ? '' : r.address, business } }));
}

/** Everyone who gets the message, with their words filled in, and how many are left out for which reason. */
export async function resolveAudience(tx: Tx, b: Bulk): Promise<{ people: Person[]; left: Partial<Record<BulkLeft, number>>; found: number }> {
  const parsed = Audience.safeParse(b.audience);
  if (!parsed.success) throw new BadRequestException({ code: 'NO_AUDIENCE', message: 'Choose who gets the message' });
  const channel = b.channel as BulkChannel;
  const t = b.templateId ? await tx.messageTemplate.findFirst({ where: { id: b.templateId, channel, isArchived: false } }) : null;
  if (b.templateId && !t) throw new BadRequestException({ code: 'TEMPLATE_NOT_FOUND', message: 'The template was removed. Choose another one' });
  const usable = (x: MessageTemplate) => channel !== 'whatsapp' || !waCannotSend({ ...asSent(x, b.fill), extras: x.extras as unknown as WaExtras });
  const versions = t ? (await tx.messageTemplate.findMany({ where: { channel, name: t.name, isArchived: false } })).filter(usable) : [];
  const found = await lookUp(tx, b, parsed.data);
  const left: Partial<Record<BulkLeft, number>> = {};
  const out = (why: BulkLeft) => { left[why] = (left[why] ?? 0) + 1; };

  // Who said stop: by number or email, on any customer record with it, and by consent.
  const addresses = [...new Set(found.map((f) => with91(channel, f)).filter(Boolean) as string[])];
  const key = (x: string) => (channel === 'whatsapp' ? toWaId(x) : x);
  const marketing = b.purpose === 'marketing' || (channel === 'whatsapp' && t?.category === 'marketing');
  const stopped = new Set<string>();
  const known = new Map<string, string>();
  for (const part of chunks(addresses)) {
    for (const o of await tx.messageOptOut.findMany({ where: { channel: { in: marketing ? [channel, `${channel}_marketing`] : [channel] }, address: { in: part.map(key) } }, select: { address: true } })) stopped.add(o.address);
    for (const c of await tx.customer.findMany({ where: { mergedIntoId: null, ...(channel === 'email' ? { email: { in: part } } : { mobile: { in: part } }) }, select: { id: true, email: true, mobile: true, whatsappOptOut: true, smsOptOut: true, emailOptOut: true, erasedAt: true } })) {
      const x = (channel === 'email' ? c.email : c.mobile)!;
      if (c.erasedAt || (channel === 'whatsapp' ? c.whatsappOptOut : channel === 'sms' ? c.smsOptOut : c.emailOptOut)) stopped.add(key(x)); else known.set(c.id, key(x));
    }
    if (marketing) {
      // The last word on marketing counts.
      const last = new Map<string, boolean>();
      const ids = [...known.keys()];
      for (const some of chunks(ids)) for (const c of await tx.customerConsent.findMany({ where: { channel: 'marketing', customerId: { in: some } }, orderBy: { createdAt: 'asc' }, select: { customerId: true, granted: true } })) last.set(c.customerId, c.granted);
      for (const [cid, granted] of last) if (!granted) stopped.add(known.get(cid)!);
    }
  }
  const recent = new Set<string>();
  if (b.skipDays > 0) {
    const since = new Date(Date.now() - b.skipDays * 86_400_000);
    for (const part of chunks(addresses)) for (const r of await tx.bulkMessageRecipient.findMany({ where: { address: { in: part }, sentAt: { gte: since }, status: 'sent', bulkId: { not: b.id }, bulk: { purpose: 'marketing' } }, select: { address: true } })) recent.add(r.address);
  }

  const seen = new Set<string>(), people: Person[] = [];
  for (const f of found) {
    const raw = channel === 'email' ? f.email : f.mobile;
    if (!raw) { out('no_address'); continue; }
    const address = with91(channel, f);
    if (!address) { out('invalid'); continue; }
    if (seen.has(address)) { out('same_person'); continue; }
    seen.add(address);
    if (f.optOut || stopped.has(key(address))) { out('opted_out'); continue; }
    if (recent.has(address)) { out('recent'); continue; }
    const version = t && f.language ? pickTemplateVersion(t, versions, f.language) : t;
    const v: Record<string, string> = {};
    let empty = false;
    for (const n of needsOf(b, version)) { const words = fillOne(n, f.values); if (!words) empty = true; if (!n.startsWith('text:')) v[n] = words; }
    if (empty) { out('missing'); continue; }
    people.push({ leadId: f.leadId, customerId: f.customerId, name: f.name, address, data: { v, ...(version && version.id !== t!.id ? { t: version.id } : {}) } });
  }
  return { people, left, found: found.length };
}
