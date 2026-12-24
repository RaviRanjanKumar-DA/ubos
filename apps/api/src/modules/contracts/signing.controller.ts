import { BadRequestException, NotFoundException, UnauthorizedException } from '../../http/exceptions';
import { z } from 'zod';
import { signersDue, validSignatureImage } from '@ubos/shared';
import type { Prisma, Tx } from '@ubos/database';
import { DbService } from '../../common/db.service';
import { ctx } from '../../common/context';
import { parse } from '../../common/errors';
import { emitEvent } from '../../common/events';
import { notify } from '../../common/notify';
import { activity } from '../../common/lead-ops';
import { storage } from '../../common/storage';
import { keyedHash, randomCode, randomToken, sameHash, sha256 } from '../../auth/crypto';
import { Mailer } from '../../auth/mailer';
import { asTenant, rateLimit } from '../integration-runtime';
import { codeLimit } from '../../common/rate-limit';
import { signLink } from './contracts.controller';
import { controller, header, param } from '../../http/router';

const Sign = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  signatureType: z.enum(['drawn', 'typed']),
  image: z.string().max(400_000).optional(),
  typedName: z.string().trim().min(2).max(120).optional(),
  agree: z.literal(true, { message: 'Tick the box to agree to sign electronically' }),
});
const Decline = z.object({ reason: z.string().trim().min(3).max(500) });
const CODE_MIN = 10;
const MIN = 60_000;
type Signer = NonNullable<Awaited<ReturnType<Tx['contractSigner']['findUnique']>>>;
type Contract = NonNullable<Awaited<ReturnType<Tx['contract']['findUnique']>>>;
const mask = (e: string) => { const [u, d] = e.split('@'); return `${u.slice(0, 2)}${'*'.repeat(Math.max(2, u.length - 2))}@${d}`; };

/**
 * Public signing page API (/sign/v1/:org/:token). The token in the emailed link identifies one signer; signing needs a
 * one-time code sent to that signer's email. Every step is recorded with time, IP and browser for the certificate.
 */
export class SigningController {
  constructor(private db: DbService, private mailer: Mailer) {}

  view(org: string, token: string, ip: string, ua?: string) {
    return this.withSigner(org, token, async (tx, s, c) => {
      if (!s.viewedAt && c.status === 'sent') {
        await tx.contractSigner.update({ where: { id: s.id }, data: { viewedAt: new Date(), status: s.status === 'sent' ? 'viewed' : s.status } });
        await this.event(tx, c.id, s.id, 'viewed', ip, ua);
      }
      const signers = await tx.contractSigner.findMany({ where: { contractId: c.id }, orderBy: { position: 'asc' } });
      const due = signersDue(signers, c.sequential).some((x) => x.id === s.id);
      const done = c.status === 'signed';
      const events = done ? await tx.contractEvent.findMany({ where: { contractId: c.id }, orderBy: { at: 'asc' } }) : [];
      return {
        organization: ctx().tenant!.name, number: c.number, title: c.title, body: c.body, bodyHash: c.bodyHash, status: c.status, expired: this.expired(c), sentAt: c.sentAt, completedAt: c.completedAt,
        me: { id: s.id, name: s.name, email: mask(s.email), status: s.status, canSign: c.status === 'sent' && !this.expired(c) && due && s.status !== 'signed' && s.status !== 'declined' },
        signers: await Promise.all(signers.map(async (x) => ({
          id: x.id, name: x.name, role: x.role, status: x.status, signedAt: x.signedAt, position: x.position,
          ...(done ? { signatureType: x.signatureType, typedName: x.typedName, signedIp: x.signedIp, signatureImage: x.signatureKey ? (await storage.get(x.signatureKey)).toString() : null } : {}),
        }))),
        certificate: done ? events.map((e) => ({ kind: e.kind, at: e.at, ip: e.ip, signer: e.signerId ? signers.find((x) => x.id === e.signerId)?.name ?? null : null })) : null,
      };
    });
  }

  /** Emails a 6-digit code to this signer. */
  code(org: string, token: string, ip: string, ua?: string) {
    return this.withSigner(org, token, async (tx, s, c) => {
      codeLimit(`sign-code:${s.id}`);
      rateLimit(`sign-code-ip:${ip}`, 10);
      await this.assertCanSign(tx, s, c);
      const code = randomCode();
      await tx.contractSigner.update({ where: { id: s.id }, data: { otpHash: keyedHash(`sign:${s.id}:${code}`), otpExpiresAt: new Date(Date.now() + CODE_MIN * MIN), otpAttempts: 0 } });
      await this.event(tx, c.id, s.id, 'code_sent', ip, ua);
      await this.mailer.send(s.email, `${code} is your signing code for ${c.number}`, `Hello ${s.name},\n\nYour code to sign "${c.title}" (${c.number}) is ${code}\n\nIt works for ${CODE_MIN} minutes. If you did not ask for it, ignore this email.\n\n${ctx().tenant!.name}`)
        .catch(() => { throw new BadRequestException({ code: 'CODE_NOT_SENT', message: 'We could not send the code just now. Please try again.' }); });
      return { sentTo: mask(s.email), minutes: CODE_MIN };
    });
  }

  async sign(org: string, token: string, body: unknown, ip: string, ua?: string) {
    const input = parse(Sign, body);
    if (input.signatureType === 'drawn' && !validSignatureImage(input.image ?? '')) throw new BadRequestException({ code: 'NO_SIGNATURE', message: 'Draw your signature in the box' });
    if (input.signatureType === 'typed' && !input.typedName) throw new BadRequestException({ code: 'NO_SIGNATURE', message: 'Type your full name as your signature' });
    const out = await this.withSigner(org, token, async (tx, s, c) => {
      rateLimit(`sign:${s.id}`, 10);
      await this.assertCanSign(tx, s, c);
      // Counted before it is compared, so parallel guesses cannot get more than five tries.
      const tried = await tx.contractSigner.updateMany({ where: { id: s.id, otpHash: { not: null }, otpExpiresAt: { gt: new Date() }, otpAttempts: { lt: 5 } }, data: { otpAttempts: { increment: 1 } } });
      if (!s.otpHash || !tried.count) return { error: new UnauthorizedException({ code: 'CODE_INVALID', message: 'The code has expired. Ask for a new one.' }) };
      if (!sameHash(keyedHash(`sign:${s.id}:${input.code}`), s.otpHash)) {
        return { error: new UnauthorizedException({ code: 'CODE_INVALID', message: 'That code is wrong' }) };
      }
      let signatureKey: string | null = null;
      if (input.signatureType === 'drawn') {
        signatureKey = `${c.tenantId}/contracts/${c.id}/${s.id}-${randomToken(6).replace(/[^A-Za-z0-9]/g, 'x')}`;
        await storage.put(signatureKey, Buffer.from(input.image!));
      }
      await tx.contractSigner.update({ where: { id: s.id }, data: { status: 'signed', signedAt: new Date(), signedIp: ip, signedUa: ua?.slice(0, 300) ?? null, signatureKey, signatureType: input.signatureType, typedName: input.signatureType === 'typed' ? input.typedName : null, otpHash: null } });
      await this.event(tx, c.id, s.id, 'signed', ip, ua, { type: input.signatureType, bodyHash: c.bodyHash });
      const signers = await tx.contractSigner.findMany({ where: { contractId: c.id }, orderBy: { position: 'asc' } });
      const mails: { name: string; email: string; link: string; subject: string; text: string }[] = [];
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: c.leadId } });
      if (signers.every((x) => x.status === 'signed')) {
        await tx.contract.update({ where: { id: c.id }, data: { status: 'signed', completedAt: new Date() } });
        await this.event(tx, c.id, null, 'completed', ip, ua);
        await tx.leadActivity.create({ data: activity(lead, null, { type: 'contract', remark: `Contract ${c.number} signed by everyone`, data: { contractId: c.id } }) });
        await emitEvent(tx, c.tenantId, c.workspaceId, 'contract.signed', { contractId: c.id, number: c.number, leadId: c.leadId, customerId: c.customerId });
        await notify(tx, [c.createdById], { type: 'contract', title: `Contract ${c.number} is signed`, body: c.title, link: `/app/contracts/${c.id}` });
        // A fresh link for each signer to keep the signed copy.
        // The person who just signed keeps the link they are on (so their page shows the signed copy).
        for (const x of signers) {
          const t = x.id === s.id ? token : randomToken(24);
          if (x.id !== s.id) await tx.contractSigner.update({ where: { id: x.id }, data: { tokenHash: sha256(t) } });
          mails.push({ name: x.name, email: x.email, link: signLink(ctx().tenant!.slug, t), subject: `Signed: ${c.title}`, text: `Everyone has signed "${c.title}" (${c.number}). Your signed copy with the audit certificate:` });
        }
      } else {
        await tx.leadActivity.create({ data: activity(lead, null, { type: 'contract', remark: `${s.name} signed contract ${c.number}`, data: { contractId: c.id } }) });
        if (c.sequential) {
          const next = signersDue(signers, true)[0];
          if (next && !next.tokenHash) {
            const t = randomToken(24);
            await tx.contractSigner.update({ where: { id: next.id }, data: { tokenHash: sha256(t), status: 'sent' } });
            await this.event(tx, c.id, next.id, 'sent', ip, ua);
            mails.push({ name: next.name, email: next.email, link: signLink(ctx().tenant!.slug, t), subject: `Please sign: ${c.title}`, text: `${ctx().tenant!.name} has sent you "${c.title}" (${c.number}) to sign. Open to read and sign:` });
          }
        }
      }
      return { mails, completed: signers.every((x) => x.status === 'signed') };
    });
    if ('error' in out) throw out.error;
    for (const m of out.mails) await this.mailer.send(m.email, m.subject, `Hello ${m.name},\n\n${m.text}\n${m.link}\n\n${ctx().tenant?.name ?? ''}`).catch(() => undefined);
    return { signed: true, completed: out.completed };
  }

  decline(org: string, token: string, body: unknown, ip: string, ua?: string) {
    const { reason } = parse(Decline, body);
    return this.withSigner(org, token, async (tx, s, c) => {
      await this.assertCanSign(tx, s, c);
      await tx.contractSigner.update({ where: { id: s.id }, data: { status: 'declined', declinedReason: reason } });
      await tx.contract.update({ where: { id: c.id }, data: { status: 'declined' } });
      await this.event(tx, c.id, s.id, 'declined', ip, ua, { reason });
      const lead = await tx.lead.findUniqueOrThrow({ where: { id: c.leadId } });
      await tx.leadActivity.create({ data: activity(lead, null, { type: 'contract', remark: `${s.name} declined contract ${c.number}: ${reason}`, data: { contractId: c.id } }) });
      await notify(tx, [c.createdById], { type: 'contract', title: `Contract ${c.number} was declined`, body: reason, link: `/app/contracts/${c.id}` });
      return { declined: true };
    });
  }

  // ── helpers ──

  private withSigner<T>(org: string, token: string, fn: (tx: Tx, s: Signer, c: Contract) => Promise<T>): Promise<T> {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new NotFoundException({ code: 'LINK_INVALID', message: 'This signing link is not valid' });
    return asTenant(this.db, org, () => this.db.tenant(async (tx) => {
      const s = await tx.contractSigner.findUnique({ where: { tokenHash: sha256(token) } });
      const c = s ? await tx.contract.findUnique({ where: { id: s.contractId } }) : null;
      if (!s || !c || c.status === 'draft') throw new NotFoundException({ code: 'LINK_INVALID', message: 'This signing link is not valid or has been replaced by a newer one' });
      return fn(tx, s, c);
    }));
  }

  private expired(c: Contract) { return c.status === 'sent' && !!c.expiresAt && c.expiresAt < new Date(); }

  private async assertCanSign(tx: Tx, s: Signer, c: Contract) {
    if (c.status === 'voided') throw new BadRequestException({ code: 'VOIDED', message: 'This contract was cancelled by the sender' });
    if (c.status !== 'sent') throw new BadRequestException({ code: 'CLOSED', message: c.status === 'signed' ? 'Already signed by everyone' : 'This contract is no longer open for signing' });
    if (this.expired(c)) throw new BadRequestException({ code: 'EXPIRED', message: 'This signing link has expired. Ask the sender for a new one.' });
    if (s.status === 'signed' || s.status === 'declined') throw new BadRequestException({ code: 'ALREADY_DONE', message: s.status === 'signed' ? 'You have already signed' : 'You declined this contract' });
    const signers = await tx.contractSigner.findMany({ where: { contractId: c.id } });
    if (!signersDue(signers, c.sequential).some((x) => x.id === s.id)) throw new BadRequestException({ code: 'NOT_YOUR_TURN', message: 'Someone else signs before you; you will get an email when it is your turn' });
  }

  private event(tx: Tx, contractId: string, signerId: string | null, kind: string, ip: string, ua?: string, data?: Record<string, unknown>) {
    return tx.contractEvent.create({ data: { tenantId: ctx().tenant!.id, contractId, signerId, kind, ip, userAgent: ua?.slice(0, 300) ?? null, data: (data ?? {}) as Prisma.InputJsonValue } });
  }
}

/** Routes of SigningController (Express). */
export const SigningRoutes = controller({ prefix: 'sign/v1/:org/:token', create: (get) => new SigningController(get(DbService), get(Mailer)) }, (r, c) => {
  r.get('', {}, (req) => c.view(param(req, 'org'), param(req, 'token'), req.ip as string, header(req, 'user-agent')));
  r.post('code', { status: 200 }, (req) => c.code(param(req, 'org'), param(req, 'token'), req.ip as string, header(req, 'user-agent')));
  r.post('sign', { status: 200 }, (req) => c.sign(param(req, 'org'), param(req, 'token'), req.body, req.ip as string, header(req, 'user-agent')));
  r.post('decline', { status: 200 }, (req) => c.decline(param(req, 'org'), param(req, 'token'), req.body, req.ip as string, header(req, 'user-agent')));
});
