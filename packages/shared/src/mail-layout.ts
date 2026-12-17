/**
 * The branded HTML layout for UBOS system emails (sign-in codes, invites, reminders, tickets, receipts...).
 * Every such email is written as plain text; this turns that text into a clean, professional HTML version
 * that is sent next to it. Plain text stays the source of truth, so nothing is lost in mail apps that block HTML.
 *
 * Safety: every piece of text is HTML-escaped; only http(s) links become clickable; no scripts, no remote CSS.
 */

export interface MailLayoutOptions {
  subject: string;
  text: string;
  /** The organization the email is sent for. Absent = a UBOS platform email (shows the UBOS logo). */
  org?: { name: string } | null;
  /** Absolute https URL of the UBOS logo picture (PNG; mail apps do not show SVG). */
  logoUrl?: string | null;
  /** The UBOS website, linked from the footer. */
  siteUrl?: string | null;
}

export const MAIL_COLORS = { green: '#0f5c4c', saffron: '#e8891c', ink: '#13241f', ink2: '#3f5049', muted: '#6b7a74', line: '#e5e1d7', paper: '#f7f4ee' } as const;

const FONT = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'()]+[^\s<>"'().,;:!?]/g;
const ONLY_URL = /^\s*(https?:\/\/[^\s<>"']+)\s*$/;
/** A 4-8 digit one-time code on a line that talks about a code. */
const CODE_LINE = /\bcode\b/i;
const CODE_RE = /\b(\d{4,8})\b/g;

/** True for an http(s) URL that parses; anything else (javascript:, data:, broken) stays plain text. */
export function safeHref(u: string): string | null {
  try {
    const p = new URL(u);
    return p.protocol === 'https:' || p.protocol === 'http:' ? p.href : null;
  } catch {
    return null;
  }
}

function inline(line: string): string {
  // Escape first, then add links: URLs never contain escaped characters we produced, except &amp; which is fine in href.
  let out = '';
  let last = 0;
  for (const m of line.matchAll(URL_RE)) {
    const href = safeHref(m[0]);
    out += codes(line.slice(last, m.index), line);
    out += href ? `<a href="${escapeHtml(href)}" style="color:${MAIL_COLORS.green};text-decoration:underline;word-break:break-all">${escapeHtml(m[0])}</a>` : escapeHtml(m[0]);
    last = (m.index ?? 0) + m[0].length;
  }
  return out + codes(line.slice(last), line);
}

function codes(part: string, line: string): string {
  const safe = escapeHtml(part);
  if (!CODE_LINE.test(line)) return safe;
  return safe.replace(CODE_RE, `<span style="display:inline-block;font-family:Menlo,Consolas,monospace;font-size:22px;font-weight:700;letter-spacing:4px;color:${MAIL_COLORS.ink};background:${MAIL_COLORS.paper};border:1px solid ${MAIL_COLORS.line};border-radius:8px;padding:6px 12px;margin:2px 0">$1</span>`);
}

function button(href: string, raw: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 4px"><tr><td style="border-radius:10px;background:${MAIL_COLORS.green}">`
    + `<a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px">Open</a>`
    + `</td></tr></table><div style="font-size:12px;line-height:1.5;color:${MAIL_COLORS.muted};word-break:break-all">${escapeHtml(raw)}</div>`;
}

/** Plain text body → HTML blocks: blank lines split paragraphs, a line that is only a link becomes a button. */
export function textToHtmlBlocks(text: string): string {
  const paras = text.replace(/\r\n?/g, '\n').trim().split(/\n{2,}/);
  return paras.map((p) => {
    const lines = p.split('\n');
    if (lines.every((l) => /^[—–-]+\s*$/.test(l))) return `<hr style="border:0;border-top:1px solid ${MAIL_COLORS.line};margin:20px 0">`;
    const parts: string[] = [];
    let buf: string[] = [];
    const flush = () => { if (buf.length) parts.push(`<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:${MAIL_COLORS.ink}">${buf.join('<br>')}</p>`); buf = []; };
    for (const l of lines) {
      if (/^[—–]\s*$/.test(l)) { flush(); parts.push(`<hr style="border:0;border-top:1px solid ${MAIL_COLORS.line};margin:20px 0">`); continue; }
      const only = l.match(ONLY_URL);
      const href = only ? safeHref(only[1]) : null;
      if (href) { flush(); parts.push(`<div style="margin:0 0 16px">${button(href, only![1])}</div>`); continue; }
      buf.push(inline(l));
    }
    flush();
    return parts.join('');
  }).join('\n');
}

/** The full HTML email: logo header, white card with the message, quiet footer. Table layout for Outlook and Gmail. */
export function mailHtml(o: MailLayoutOptions): string {
  const org = o.org?.name?.trim();
  const logo = o.logoUrl ? safeHref(o.logoUrl) : null;
  const site = o.siteUrl ? safeHref(o.siteUrl) : null;
  const preheader = escapeHtml(o.text.replace(/\s+/g, ' ').trim().slice(0, 140));
  const header = org
    ? `<span style="font-family:${FONT};font-size:20px;font-weight:700;color:${MAIL_COLORS.ink}">${escapeHtml(org)}</span>`
    : `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
      + (logo ? `<td style="padding-right:10px;vertical-align:middle"><img src="${escapeHtml(logo)}" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px"></td>` : '')
      + `<td style="vertical-align:middle;font-family:${FONT};font-size:22px;font-weight:700;letter-spacing:0.5px;color:${MAIL_COLORS.ink}">UBOS</td></tr></table>`;
  const siteLink = site ? `<a href="${escapeHtml(site)}" style="color:${MAIL_COLORS.muted};text-decoration:underline">${escapeHtml(new URL(site).host)}</a>` : 'UBOS';
  const footer = org
    ? `Sent by ${escapeHtml(org)} using UBOS · ${siteLink}`
    : `UBOS · Unified Business Operating System · ${siteLink}<br>This is an automatic email about your UBOS account.`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(o.subject)}</title></head>
<body style="margin:0;padding:0;background:${MAIL_COLORS.paper};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${MAIL_COLORS.paper}"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
<tr><td style="padding:0 4px 18px">${header}</td></tr>
<tr><td style="background:#ffffff;border:1px solid ${MAIL_COLORS.line};border-top:4px solid ${MAIL_COLORS.green};border-radius:14px;padding:28px 28px 16px;font-family:${FONT}">
${textToHtmlBlocks(o.text)}
</td></tr>
<tr><td style="padding:18px 6px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${MAIL_COLORS.muted};text-align:center">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}
