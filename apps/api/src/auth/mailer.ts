import { Logger } from '../common/logger';
import nodemailer from 'nodemailer';
import { contextStore } from '../common/context';
import { DbService } from '../common/db.service';
import { holdSandboxMail } from '../common/sandbox-guard';
import { mailHtml } from '@ubos/shared';

const webOrigin = () => (process.env.WEB_ORIGIN ?? 'http://localhost:3030').split(',')[0].trim().replace(/\/$/, '');
/** Picture used in the email header (PNG, served from the web app's public folder). MAIL_LOGO_URL overrides it. */
const logoUrl = () => process.env.MAIL_LOGO_URL || `${webOrigin()}/email-logo.png`;
const siteUrl = () => process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || webOrigin();

export const mailTransport = (env: Record<string, string | undefined>) => ({
  host: env.SMTP_HOST ?? 'localhost',
  port: Number(env.SMTP_PORT ?? 1025),
  secure: env.SMTP_SECURE === 'true',
  auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
});

/** Sends mail via SMTP. Locally this is Mailpit (http://localhost:8025) — nothing leaves the laptop. */
export class Mailer {
  private readonly log = new Logger('Mailer');
  private current: { key: string; transport: ReturnType<typeof nodemailer.createTransport> } | null = null;
  /** The mail server in use; a new one as soon as the owner changes it in the console. */
  private get transport() {
    const options = mailTransport(process.env), key = JSON.stringify(options);
    if (this.current?.key !== key) this.current = { key, transport: nodemailer.createTransport(options) };
    return this.current.transport;
  }

  constructor(private readonly db?: DbService) {}

  async send(to: string, subject: string, text: string, attachments?: { filename: string; content: string; contentType?: string }[], opts: { html?: string; headers?: Record<string, string>; fromName?: string } = {}) {
    // Sandbox (7.3): mail to anyone outside the sandbox team is kept on the Sandbox page instead of being sent.
    if (this.db && (await holdSandboxMail(this.db.platform, contextStore.getStore()?.tenant?.id, to, subject, text))) return;
    try {
      const from = process.env.MAIL_FROM ?? 'UBOS <no-reply@ubos.local>';
      const address = from.match(/<([^>]+)>/)?.[1] ?? from;
      // Every plain-text email also gets the branded HTML version (logo, card, footer); callers with their own HTML keep it.
      const tenant = contextStore.getStore()?.tenant;
      const html = opts.html ?? mailHtml({ subject, text, org: tenant ? { name: tenant.name } : null, logoUrl: logoUrl(), siteUrl: siteUrl() });
      await this.transport.sendMail({ from: opts.fromName ? `"${opts.fromName.replace(/"/g, '')}" <${address}>` : from, to, subject, text, html, ...(opts.headers ? { headers: opts.headers } : {}), ...(attachments?.length ? { attachments } : {}) });
    } catch (e) {
      this.log.error(`Mail to ${to} failed: ${e instanceof Error ? e.message : e}`);
      throw e;
    }
  }
}
