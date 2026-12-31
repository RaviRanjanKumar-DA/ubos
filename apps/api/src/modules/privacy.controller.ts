import { MEMBERSHIP_LIVE } from '@ubos/shared';
import { BadRequestException, ConflictException, NotFoundException } from '../http/exceptions';
import { z } from 'zod';
import { decrypt } from '../auth/crypto';
import { DbService } from '../common/db.service';
import { auth, tenantId } from '../common/context';
import { parse } from '../common/errors';
import { customerScope } from '../common/scope';
import { storage } from '../common/storage';
import { CONSENT_CHANNELS, currentConsent, privacySettings, recordConsent } from '../common/consent';
import { Prisma, type Tx } from '@ubos/database';
import { controller, param, query } from '../http/router';

const SettingsBody = z.object({
  noticeText: z.string().trim().min(20, 'Write the notice (at least a few lines)').max(20_000), noticeUrl: z.string().trim().url().max(500).refine((u) => /^https?:\/\//i.test(u), 'The notice link must start with https:// or http://').nullable().optional().or(z.literal('')),
  grievanceName: z.string().trim().min(2).max(120), grievanceEmail: z.string().trim().email().max(160), grievancePhone: z.string().trim().max(30).nullable().optional(),
  requireFormConsent: z.boolean(), responseDays: z.number().int().min(1).max(90), newVersion: z.boolean().default(false),
});
const ConsentBody = z.object({ channel: z.enum(CONSENT_CHANNELS), granted: z.boolean(), note: z.string().trim().max(300).optional() });
const RequestBody = z.object({
  customerId: z.string().uuid().nullable().optional(), kind: z.enum(['access', 'correction', 'erase', 'withdraw']), requesterName: z.string().trim().min(2).max(120),
  requesterContact: z.string().trim().min(5).max(160), via: z.enum(['email', 'phone', 'in_person', 'form', 'portal']), details: z.string().trim().max(2000).optional(),
});
const ERASED = '[erased]';

/** Lines of bulk messages about this person, also from a pasted list with their number or email. */
const bulkRowsOf = (c: { id: string; mobile: string | null; email: string | null }, leadIds: string[]): Prisma.BulkMessageRecipientWhereInput => ({ OR: [{ customerId: c.id }, { leadId: { in: leadIds } }, { address: { in: [c.mobile, c.email?.toLowerCase()].filter((x): x is string => !!x) } }] });

/**
 * Data protection (DPDP Act 2023): privacy notice and grievance officer, consent records, data requests with due dates,
 * "show my data" export and erasure. Erasure removes personal data and keeps records needed for counts and the law
 * (invoices and payments, consent history).
 */
export class PrivacyController {
  constructor(private db: DbService) {}

  private async customer(tx: Tx, id: string, perm: 'crm.customer.view' | 'crm.customer.update' = 'crm.customer.view') {
    const orgWide = auth().permissions[perm as never] === 'ORGANIZATION' || auth().permissions['privacy.manage' as never] === 'ORGANIZATION';
    const c = await tx.customer.findFirst({ where: { id, mergedIntoId: null, ...(orgWide ? {} : await customerScope(tx, perm as never)) } });
    if (!c) throw new NotFoundException({ code: 'CUSTOMER_NOT_FOUND', message: 'Customer not found' });
    return c;
  }

  settings() { return this.db.tenant((tx) => privacySettings(tx)); }

  /** Saving with newVersion counts as a new notice: later consents record the new version. */
  save(body: unknown) {
    const input = parse(SettingsBody, body);
    return this.db.tenant(async (tx) => {
      const old = await privacySettings(tx);
      const version = !old.id ? 1 : input.newVersion ? old.noticeVersion + 1 : old.noticeVersion;
      const data = { noticeText: input.noticeText, noticeUrl: input.noticeUrl || null, grievanceName: input.grievanceName, grievanceEmail: input.grievanceEmail, grievancePhone: input.grievancePhone || null, requireFormConsent: input.requireFormConsent, responseDays: input.responseDays, noticeVersion: version, ...(version !== old.noticeVersion || !old.id ? { noticeUpdatedAt: new Date() } : {}) };
      const s = await tx.privacySetting.upsert({ where: { tenantId: tenantId() }, create: { tenantId: tenantId(), ...data }, update: data });
      await this.db.audit(tx, { entity: 'privacy', entityId: s.id, action: 'privacy.settings_saved', newValue: { version, grievance: input.grievanceName, requireFormConsent: input.requireFormConsent, responseDays: input.responseDays } });
      return s;
    });
  }

  // ---- Consent ----
  consents(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.customer(tx, id);
      const { current, history } = await currentConsent(tx, c.id);
      const users = new Map((await tx.user.findMany({ where: { id: { in: history.map((h) => h.byUserId!).filter(Boolean) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return { current, optOut: { whatsapp: c.whatsappOptOut, sms: c.smsOptOut, email: c.emailOptOut }, erasedAt: c.erasedAt, history: history.map((h) => ({ ...h, by: h.byUserId ? users.get(h.byUserId) ?? '—' : null })) };
    });
  }

  setConsent(id: string, body: unknown) {
    const input = parse(ConsentBody, body);
    return this.db.tenant(async (tx) => {
      const c = await this.customer(tx, id, 'crm.customer.update');
      if (c.erasedAt) throw new ConflictException({ code: 'ERASED', message: 'This customer\'s data was erased' });
      await recordConsent(tx, { customerId: c.id, channel: input.channel, granted: input.granted, source: 'manual', byUserId: auth().userId, note: input.note ?? null, noticeVersion: (await privacySettings(tx)).noticeVersion });
      await this.db.audit(tx, { entity: 'customer', entityId: c.id, action: input.granted ? 'consent.granted' : 'consent.withdrawn', newValue: { channel: input.channel, note: input.note ?? null } });
      return { ok: true };
    });
  }

  // ---- "Show my data" ----
  export(id: string) {
    return this.db.tenant(async (tx) => {
      const c = await this.customer(tx, id);
      const leads = await tx.lead.findMany({ where: { customerId: c.id }, include: { activities: { orderBy: { createdAt: 'asc' }, select: { type: true, remark: true, disposition: true, durationSec: true, createdAt: true } }, followUps: { select: { dueAt: true, note: true, doneAt: true } } } });
      const [convs, calls, invoices, payments, tickets, consents, packages, access, bookings] = await Promise.all([
        tx.conversation.findMany({ where: { customerId: c.id }, select: { channel: true, createdAt: true, id: true } }),
        tx.call.findMany({ where: { customerId: c.id }, select: { startedAt: true, direction: true, talkSec: true, disposition: true, phone: true } }),
        tx.invoice.findMany({ where: { customerId: c.id }, select: { number: true, issuedAt: true, totalPaise: true, paidPaise: true, status: true, creditNotes: { select: { kind: true, number: true, issuedAt: true, reason: true, totalPaise: true, refundPaise: true, refundedAt: true, status: true } } } }),
        tx.payment.findMany({ where: { customerId: c.id }, select: { amountPaise: true, receivedAt: true, mode: true, receiptNumber: true } }),
        tx.ticket.findMany({ where: { customerId: c.id }, select: { number: true, subject: true, status: true, createdAt: true, messages: { select: { body: true, kind: true, createdAt: true } } } }),
        tx.customerConsent.findMany({ where: { customerId: c.id }, orderBy: { createdAt: 'asc' }, select: { channel: true, granted: true, source: true, noticeVersion: true, createdAt: true } }),
        tx.customerPackage.findMany({ where: { customerId: c.id } }), tx.customerAccess.findMany({ where: { customerId: c.id }, select: { id: true, status: true, startsAt: true, expiresAt: true } }),
        tx.booking.findMany({ where: { leadId: { in: leads.map((l) => l.id) } }, select: { name: true, mobile: true, email: true, startAt: true, status: true } }),
      ]);
      const loyaltyPoints = await tx.loyaltyEntry.findMany({ where: { customerId: c.id }, orderBy: { createdAt: 'asc' }, select: { kind: true, points: true, note: true, createdAt: true, expiresAt: true } });
      const affiliate = await tx.partner.findMany({ where: { customerId: c.id }, select: { code: true, name: true, email: true, mobile: true, status: true, createdAt: true } });
      const certificates = await tx.certificate.findMany({ where: { customerId: c.id }, select: { seq: true, name: true, course: true, issuedOn: true, status: true } });
      const community = await tx.communityMember.findMany({ where: { customerId: c.id }, select: { name: true, points: true, joinedAt: true, community: { select: { name: true } }, posts: { where: { deletedAt: null }, select: { text: true, createdAt: true } }, comments: { where: { deletedAt: null }, select: { text: true, createdAt: true } } } });
      const lessons = (await tx.lessonProgress.findMany({ where: { customerId: c.id }, select: { firstAt: true, doneAt: true, lesson: { select: { title: true } } } })).map((l) => ({ lesson: l.lesson.title, openedAt: l.firstAt, finishedAt: l.doneAt }));
      const videos = (await tx.videoView.findMany({ where: { customerId: c.id }, select: { firstAt: true, percent: true, completedAt: true, video: { select: { title: true } } } })).map((v) => ({ video: v.video.title, openedAt: v.firstAt, percent: v.percent, finishedAt: v.completedAt }));
      const tests = (await tx.assessmentAttempt.findMany({ where: { customerId: c.id }, select: { startedAt: true, submittedAt: true, score: true, maxScore: true, passed: true, remark: true, questions: true, answers: true, assessment: { select: { title: true } }, files: { select: { name: true } } } })).map(({ assessment, questions, answers, files, ...t }) => ({ test: assessment.title, ...t, answers: (questions as { id: string; text: string }[]).map((q) => ({ question: q.text, answer: (answers as Record<string, unknown>)[q.id] ?? null })), files: files.map((f) => f.name) }));
      const batches = (await tx.batchStudent.findMany({ where: { customerId: c.id }, select: { rollNo: true, joinedOn: true, leftOn: true, batch: { select: { name: true } }, marks: { select: { mark: true, class: { select: { date: true } } } } } })).map(({ batch, marks, ...b }) => ({ batch: batch.name, ...b, attendance: marks.map((m) => ({ date: m.class.date, mark: m.mark })) }));
      const parent = await tx.studentParent.findUnique({ where: { customerId: c.id }, select: { name: true, relation: true, mobile: true, email: true, canMessage: true, agreedAt: true } });
      const memberships = (await tx.membership.findMany({ where: { customerId: c.id }, select: { plan: { select: { name: true } }, status: true, pricePaise: true, every: true, consentAt: true, startedAt: true, endedAt: true, charges: { select: { amountPaise: true, paidAt: true, paymentId: true } } } })).map(({ plan, ...m }) => ({ plan: plan.name, ...m }));
      const orders = await tx.checkoutOrder.findMany({ where: { customerId: c.id }, select: { page: { select: { title: true } }, name: true, mobile: true, email: true, stateCode: true, gstin: true, address: true, items: true, totalPaise: true, status: true, paidAt: true, createdAt: true } });
      const storeOrders = await tx.storeOrder.findMany({ where: { customerId: c.id }, select: { name: true, mobile: true, email: true, address: true, city: true, pincode: true, stateCode: true, gstin: true, note: true, lines: true, totalPaise: true, pay: true, status: true, createdAt: true, returns: { select: { reason: true, note: true, status: true, createdAt: true } } } });
      const surveyAnswers = await tx.surveyResponse.findMany({ where: { customerId: c.id, status: 'answered' }, select: { rating: true, comment: true, answers: true, answeredAt: true } });
      const messages = await tx.message.findMany({ where: { conversationId: { in: convs.map((x) => x.id) } }, orderBy: { createdAt: 'asc' }, select: { conversationId: true, direction: true, body: true, subject: true, createdAt: true } });
      const notes = await tx.conversationNote.findMany({ where: { conversationId: { in: convs.map((x) => x.id) } }, orderBy: { createdAt: 'asc' }, select: { body: true, createdAt: true } });
      const bulkMessages = (await tx.bulkMessageRecipient.findMany({ where: bulkRowsOf(c, leads.map((l) => l.id)), select: { address: true, status: true, sentAt: true, repliedAt: true, bulk: { select: { name: true, channel: true } } } })).map(({ bulk, ...b }) => ({ message: bulk.name, channel: bulk.channel, ...b }));
      const s = await privacySettings(tx);
      await this.db.audit(tx, { entity: 'customer', entityId: c.id, action: 'privacy.data_exported', newValue: { code: c.code } });
      return JSON.stringify({
        exportedAt: new Date().toISOString(), organization: { grievanceOfficer: s.grievanceName, grievanceEmail: s.grievanceEmail },
        customer: { code: c.code, name: c.name, mobile: c.mobile, alternateMobiles: c.alternateMobiles, email: c.email, alternateEmails: c.alternateEmails, city: c.city, gstin: c.gstin, billingAddress: c.billingAddress, pan: c.panEncrypted ? decrypt(c.panEncrypted) : null, customFields: c.customFields, createdAt: c.createdAt },
        leads: leads.map((l) => ({ createdAt: l.createdAt, source: l.source, customFields: l.customFields, activities: l.activities, followUps: l.followUps })),
        conversations: convs.map((cv) => ({ channel: cv.channel, startedAt: cv.createdAt, messages: messages.filter((m) => m.conversationId === cv.id).map(({ conversationId, ...m }) => m) })),
        calls, invoices, payments, tickets, bookings, packages, access, consents, loyaltyPoints, affiliate, certificates, community, lessons, videos, tests, batches, parent, memberships, orders, storeOrders, surveyAnswers, notes, bulkMessages,
      }, null, 2);
    });
  }

  // ---- Requests ----
  requests(status?: string) {
    return this.db.tenant(async (tx) => {
      const rows = await tx.dataRequest.findMany({ where: status && ['open', 'done', 'rejected'].includes(status) ? { status } : {}, orderBy: [{ status: 'asc' }, { dueAt: 'asc' }], take: 300 });
      const custs = new Map((await tx.customer.findMany({ where: { id: { in: rows.map((r) => r.customerId!).filter(Boolean) } }, select: { id: true, code: true, name: true } })).map((c) => [c.id, c]));
      const now = new Date();
      return rows.map((r) => ({ ...r, customer: r.customerId ? custs.get(r.customerId) ?? null : null, overdue: r.status === 'open' && r.dueAt < now }));
    });
  }

  createRequest(body: unknown) {
    const input = parse(RequestBody, body);
    return this.db.tenant(async (tx) => {
      if (input.customerId) await this.customer(tx, input.customerId);
      const s = await privacySettings(tx);
      const r = await tx.dataRequest.create({ data: { tenantId: tenantId(), customerId: input.customerId ?? null, kind: input.kind, requesterName: input.requesterName, requesterContact: input.requesterContact, via: input.via, details: input.details ?? null, dueAt: new Date(Date.now() + s.responseDays * 86_400_000), createdById: auth().userId } });
      await this.db.audit(tx, { entity: 'data_request', entityId: r.id, action: 'privacy.request_created', newValue: { kind: r.kind, via: r.via, customerId: r.customerId } });
      return r;
    });
  }

  closeRequest(id: string, body: unknown) {
    const input = parse(z.object({ status: z.enum(['done', 'rejected']), outcome: z.string().trim().min(3).max(1000) }), body);
    return this.db.tenant(async (tx) => {
      const r = await tx.dataRequest.findFirst({ where: { id, status: 'open' } });
      if (!r) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'Open request not found' });
      await tx.dataRequest.update({ where: { id }, data: { status: input.status, outcome: input.outcome, handledById: auth().userId, completedAt: new Date() } });
      await this.db.audit(tx, { entity: 'data_request', entityId: id, action: input.status === 'done' ? 'privacy.request_done' : 'privacy.request_rejected', newValue: { outcome: input.outcome } });
      return { ok: true };
    });
  }

  /**
   * Erases a customer's personal data: details on the customer, leads, remarks, messages, call numbers and recordings,
   * tickets, bookings and notes. Invoices and payments stay (tax law), as does the consent history (proof). Cannot be undone:
   * the customer code must be typed to confirm.
   */
  erase(id: string, body: unknown) {
    const input = parse(z.object({ confirmCode: z.string().trim().min(1).max(40), requestId: z.string().uuid().optional() }), body);
    return this.db.tenant(async (tx) => {
      const c = await this.customer(tx, id);
      if (c.isWalkIn) throw new BadRequestException({ code: 'WALK_IN', message: 'The walk-in record holds no personal data and stands for many people' });
      if (c.erasedAt) throw new ConflictException({ code: 'ALREADY_ERASED', message: 'This customer\'s data was already erased' });
      if (input.confirmCode.toUpperCase() !== c.code.toUpperCase()) throw new BadRequestException({ code: 'CONFIRM_CODE', message: `Type the customer code ${c.code} to confirm` });
      // Nobody could stop the payments of someone we no longer know.
      if (await tx.membership.count({ where: { customerId: c.id, status: { in: ['created', ...MEMBERSHIP_LIVE] } } })) throw new ConflictException({ code: 'HAS_MEMBERSHIP', message: 'Cancel this customer\'s membership first, so that no more money is taken' });
      const leadIds = (await tx.lead.findMany({ where: { customerId: c.id }, select: { id: true } })).map((l) => l.id);
      const convIds = (await tx.conversation.findMany({ where: { customerId: c.id }, select: { id: true } })).map((x) => x.id);
      const ticketIds = (await tx.ticket.findMany({ where: { customerId: c.id }, select: { id: true } })).map((x) => x.id);
      const recordings = await tx.call.findMany({ where: { customerId: c.id, recordingKey: { not: null } }, select: { recordingKey: true } });
      await tx.customer.update({ where: { id: c.id }, data: { name: `Erased customer ${c.code}`, mobile: null, alternateMobiles: [], email: null, alternateEmails: [], city: null, gstin: null, billingAddress: null, panEncrypted: null, panLast4: null, panHash: null, aadhaarLast4: null, customFields: {}, whatsappOptOut: true, smsOptOut: true, emailOptOut: true, erasedAt: new Date(), erasedById: auth().userId } });
      await tx.lead.updateMany({ where: { id: { in: leadIds } }, data: { customFields: {} } });
      await tx.leadActivity.updateMany({ where: { leadId: { in: leadIds }, remark: { not: null } }, data: { remark: ERASED } });
      await tx.salesOrder.updateMany({ where: { leadId: { in: leadIds }, shipTo: { not: null } }, data: { shipTo: ERASED } });
      await tx.shipment.updateMany({ where: { dispatch: { order: { leadId: { in: leadIds } } } }, data: { to: {}, steps: [] } });
      await tx.followUp.updateMany({ where: { leadId: { in: leadIds }, note: { not: null } }, data: { note: null } });
      await tx.task.updateMany({ where: { leadId: { in: leadIds }, notes: { not: null } }, data: { notes: null } });
      const chatFiles = await tx.message.findMany({ where: { conversationId: { in: convIds }, mediaKey: { not: null } }, select: { mediaKey: true } });
      await tx.message.updateMany({ where: { conversationId: { in: convIds } }, data: { body: ERASED, subject: null, reaction: null } });
      await tx.message.updateMany({ where: { conversationId: { in: convIds }, mediaState: { not: null } }, data: { mediaState: 'gone', mediaKey: null, mediaId: null, mediaName: null } });
      await tx.conversationNote.deleteMany({ where: { conversationId: { in: convIds } } });
      // The numbers of the report stay, without the person. That they said stop stays too, so nobody writes to them again.
      await tx.bulkMessageRecipient.updateMany({ where: { AND: [bulkRowsOf(c, leadIds)], status: { in: ['queued', 'listed'] } }, data: { status: 'skipped', error: 'Customer data erased' } });
      for (const r of await tx.bulkMessageRecipient.findMany({ where: bulkRowsOf(c, leadIds), select: { id: true } })) await tx.bulkMessageRecipient.update({ where: { id: r.id }, data: { name: null, address: `erased-${r.id}`, data: {} } });
      await tx.whatsAppOrder.updateMany({ where: { conversationId: { in: convIds } }, data: { note: null } });
      for (const cv of convIds) await tx.conversation.update({ where: { id: cv }, data: { waId: `erased-${cv}`, waUserId: null, contactName: null, adInfo: Prisma.DbNull } });
      await tx.call.updateMany({ where: { customerId: c.id }, data: { phone: ERASED, remark: null, recordingKey: null, recordingLinkEnc: null, recordingStatus: 'deleted', transcript: null, aiSummary: null, aiIntent: null, aiNextSteps: [] } });
      await tx.aiCallerCall.updateMany({ where: { customerId: c.id }, data: { phone: ERASED, summary: null } });
      await tx.ticket.updateMany({ where: { id: { in: ticketIds } }, data: { subject: ERASED, description: ERASED } });
      await tx.ticketMessage.updateMany({ where: { ticketId: { in: ticketIds } }, data: { body: ERASED } });
      await tx.partner.updateMany({ where: { customerId: c.id }, data: { name: ERASED, contactName: null, email: null, mobile: null, city: null, gstin: null, notes: null, payToEnc: null, refCode: null, status: 'paused' } });
      // The public check page of a certificate shows the name, so it is erased there too and the certificate stops being valid.
      await tx.certificate.updateMany({ where: { customerId: c.id }, data: { name: ERASED, email: null, emailStatus: 'none', status: 'revoked', revokedAt: new Date(), revokeReason: 'Personal data erased' } });
      // The stars stay in the averages; what the person wrote goes, and links not used yet stop working.
      await tx.checkoutOrder.updateMany({ where: { customerId: c.id }, data: { name: ERASED, mobile: null, email: null, gstin: null, address: null } });
      await tx.storeOrder.updateMany({ where: { customerId: c.id }, data: { name: ERASED, mobile: null, email: null, gstin: null, address: null, city: null, pincode: null, note: null } });
      await tx.storeReturn.updateMany({ where: { order: { customerId: c.id } }, data: { note: null } });
      await tx.surveyResponse.updateMany({ where: { customerId: c.id }, data: { comment: null, answers: [], contactName: null, contactPhone: null, handledNote: null, tokenHash: null } });
      await tx.surveyResponse.updateMany({ where: { customerId: c.id, status: 'queued' }, data: { status: 'skipped', problem: 'Customer data erased' } });
      await tx.reviewRequest.deleteMany({ where: { customerId: c.id } });
      // Marks stay for the averages; what the student wrote and handed in goes.
      const papers = (await tx.assessmentAttempt.findMany({ where: { customerId: c.id }, select: { id: true } })).map((x) => x.id);
      const handedIn = await tx.assessmentFile.findMany({ where: { attemptId: { in: papers } }, select: { key: true } });
      await tx.assessmentFile.deleteMany({ where: { attemptId: { in: papers } } });
      await tx.assessmentAttempt.updateMany({ where: { id: { in: papers } }, data: { answers: {}, remark: null } });
      // No more news to the phones they used.
      await tx.portalDevice.deleteMany({ where: { sessionId: { in: (await tx.portalSession.findMany({ where: { customerId: c.id }, select: { id: true } })).map((x) => x.id) } } });
      // What they wrote in a community goes, with its photos; answers of others stay.
      const inside = (await tx.communityMember.findMany({ where: { customerId: c.id }, select: { id: true } })).map((m) => m.id);
      const photos = await tx.communityPhoto.findMany({ where: { memberId: { in: inside } }, select: { fileKey: true } });
      await tx.communityPhoto.deleteMany({ where: { memberId: { in: inside } } });
      await tx.communityPost.updateMany({ where: { memberId: { in: inside } }, data: { text: '', deletedAt: new Date(), pinnedAt: null } });
      const said = (await tx.communityComment.findMany({ where: { memberId: { in: inside }, deletedAt: null, hiddenAt: null }, select: { postId: true } })).map((x) => x.postId);
      await tx.communityComment.updateMany({ where: { memberId: { in: inside } }, data: { text: '', deletedAt: new Date() } });
      for (const postId of said) await tx.communityPost.update({ where: { id: postId }, data: { commentCount: { decrement: 1 } } });
      await tx.communityReport.updateMany({ where: { memberId: { in: inside } }, data: { reason: ERASED } });
      await tx.communityMember.updateMany({ where: { id: { in: inside } }, data: { name: ERASED, mails: false, blockedAt: new Date() } });
      // The parent's contact and what was written to them go; attendance stays as numbers without a name.
      await tx.studentParent.deleteMany({ where: { customerId: c.id } });
      await tx.parentMessage.deleteMany({ where: { student: { customerId: c.id } } });
      await tx.batchStudent.updateMany({ where: { customerId: c.id, leftOn: null }, data: { leftOn: new Date(new Date().toISOString().slice(0, 10)) } });
      await tx.booking.updateMany({ where: { leadId: { in: leadIds } }, data: { name: ERASED, mobile: null, email: null, note: null } });
      await tx.loyaltyEntry.updateMany({ where: { customerId: c.id, kind: 'adjust' }, data: { note: ERASED } });
      if (input.requestId) await tx.dataRequest.updateMany({ where: { id: input.requestId, status: 'open' }, data: { status: 'done', outcome: 'Personal data erased', handledById: auth().userId, completedAt: new Date(), customerId: c.id } });
      await this.db.audit(tx, { entity: 'customer', entityId: c.id, action: 'customer.erased', newValue: { code: c.code, leads: leadIds.length, conversations: convIds.length, tickets: ticketIds.length, recordings: recordings.length, requestId: input.requestId ?? null } });
      // Recording files go once the database change is safe to keep.
      for (const f of chatFiles) await storage.remove(f.mediaKey!).catch(() => undefined);
      for (const r of recordings) await storage.remove(r.recordingKey!).catch(() => undefined);
      for (const p of photos) await storage.remove(p.fileKey).catch(() => undefined);
      for (const f of handedIn) await storage.remove(f.key).catch(() => undefined);
      return { ok: true, leads: leadIds.length, conversations: convIds.length, tickets: ticketIds.length, recordings: recordings.length };
    });
  }
}

/** Routes of PrivacyController (Express). */
export const PrivacyRoutes = controller({ prefix: 'api/v1/privacy', create: (get) => new PrivacyController(get(DbService)) }, (r, c) => {
  r.get('settings', { perm: 'crm.lead.view' }, () => c.settings());
  r.put('settings', { perm: 'privacy.manage', minScope: 'ORGANIZATION' }, (req) => c.save(req.body));
  r.get('customers/:id/consents', { perm: 'crm.customer.view' }, (req) => c.consents(param(req, 'id')));
  r.post('customers/:id/consents', { perm: 'crm.customer.update' }, (req) => c.setConsent(param(req, 'id'), req.body));
  r.get('customers/:id/export', { perm: 'privacy.manage', headers: { 'Content-Type': 'application/json; charset=utf-8' } }, (req) => c.export(param(req, 'id')));
  r.get('requests', { perm: 'privacy.manage' }, (req) => c.requests(query(req, 'status')));
  r.post('requests', { perm: 'privacy.manage' }, (req) => c.createRequest(req.body));
  r.post('requests/:id/close', { perm: 'privacy.manage', status: 200 }, (req) => c.closeRequest(param(req, 'id'), req.body));
  r.post('customers/:id/erase', { perm: 'privacy.manage', minScope: 'ORGANIZATION', status: 200 }, (req) => c.erase(param(req, 'id'), req.body));
});
