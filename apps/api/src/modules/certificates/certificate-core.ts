import { randomInt } from 'node:crypto';
import QRCode from 'qrcode';
import type { Prisma } from '@ubos/database';
import { CODE_LETTERS, certificateNumber, showCertificateCode, type CertificateLook } from '@ubos/shared';
import type { Mailer } from '../../auth/mailer';
import type { DbService } from '../../common/db.service';
import { webBase } from '../connected/providers';

const PER_RUN = 50;
type Row = Prisma.CertificateGetPayload<object>;

export const newCode = () => Array.from({ length: 12 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
export const certificateUrl = (org: string, code: string) => `${webBase()}/certificate/${encodeURIComponent(org)}/${code}`;

/** Everything needed to draw one certificate, with the QR code that opens its check page. */
export async function certificateSheet(org: { slug: string; name: string }, c: Pick<Row, 'seq' | 'code' | 'name' | 'course' | 'issuedOn' | 'look'>, hasLogo: boolean) {
  const url = certificateUrl(org.slug, c.code);
  return { organization: org.name, number: certificateNumber(c.seq), code: showCertificateCode(c.code), name: c.name, course: c.course, issuedOn: c.issuedOn.toISOString().slice(0, 10), look: c.look as unknown as CertificateLook, hasLogo, url, qrSvg: await QRCode.toString(url, { type: 'svg', margin: 0 }) };
}

/** Emails certificates that are waiting, a few at a time, so giving 500 of them never holds up the page. Runs from the scheduler. */
export async function sendDueCertificates(db: DbService, mailer: Mailer, org: { slug: string; name: string }) {
  const rows = await db.tenant((tx) => tx.certificate.findMany({ where: { emailStatus: 'queued' }, orderBy: { seq: 'asc' }, take: PER_RUN }));
  let sent = 0;
  for (const c of rows) {
    // Claimed first (also checks it was not cancelled meanwhile), so two runs at once cannot email it twice.
    const claimed = await db.tenant((tx) => tx.certificate.updateMany({ where: { id: c.id, emailStatus: 'queued', status: 'valid' }, data: { emailStatus: 'sent' } }));
    if (!claimed.count) continue;
    const text = `Hello ${c.name},\n\nCongratulations! Your certificate for ${c.course} is ready.\n\nOpen it here to print it or save it as PDF:\n${certificateUrl(org.slug, c.code)}\n\nAnyone you show it to can check it with the QR code on it, or with the code ${showCertificateCode(c.code)}.\n\nThank you,\n${org.name}`;
    try { await mailer.send(c.email!, `Your certificate: ${c.course}`, text, undefined, { fromName: org.name }); sent++; }
    catch { await db.tenant((tx) => tx.certificate.updateMany({ where: { id: c.id, emailStatus: 'sent' }, data: { emailStatus: 'failed' } })); }
  }
  return sent;
}
