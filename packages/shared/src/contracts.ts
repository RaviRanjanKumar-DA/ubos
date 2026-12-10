// Contracts and e-signature: templates with {{merge.fields}}, a safe document format, and the signing rules.

export const CONTRACT_KINDS = { agreement: 'Agreement', quote: 'Quote acceptance', offer_letter: 'Offer letter', other: 'Other' } as const;
export type ContractKind = keyof typeof CONTRACT_KINDS;
export const SIGNER_ROLES = { customer: 'Customer', company: 'Our company', witness: 'Witness' } as const;
export type SignerRole = keyof typeof SIGNER_ROLES;

/** Merge fields offered in the template editor. Custom lead fields are {{lead.<key>}}. */
export const CONTRACT_FIELDS: Record<string, string> = {
  'customer.name': 'Customer name', 'customer.code': 'Customer ID', 'customer.email': 'Customer email', 'customer.mobile': 'Customer mobile',
  'customer.city': 'Customer city', 'customer.address': 'Billing address', 'customer.gstin': 'Customer GSTIN',
  'lead.owner': 'Lead owner', 'lead.source': 'Lead source', 'lead.business_line': 'Business line',
  'org.name': 'Organization name', 'org.legal_name': 'Legal name (billing profile)', 'org.gstin': 'Our GSTIN', 'org.address': 'Our address',
  'quote.number': 'Quote number', 'quote.total': 'Quote total (₹)', 'quote.items': 'Quote items (one per line)', 'quote.valid_until': 'Quote valid until',
  'contract.number': 'Contract number', 'today': 'Today’s date',
};

/** Fills {{field}} placeholders; unknown or empty fields become "________" so a gap is visible before sending. */
export function fillContract(body: string, values: Record<string, string | null | undefined>) {
  const missing = new Set<string>();
  const text = (body ?? '').replace(/\{\{\s*([a-z][a-z0-9_]*(?:\.[a-z0-9_]+)*)\s*\}\}/gi, (_, key: string) => {
    const v = values[key.toLowerCase()];
    if (v === undefined || v === null || String(v).trim() === '') { missing.add(key.toLowerCase()); return '________'; }
    return String(v);
  });
  return { text, missing: [...missing] };
}

/** Placeholders still in a body (for the "fill before sending" warning). */
export const unfilledFields = (body: string) => [...new Set([...(body ?? '').matchAll(/\{\{\s*([a-z0-9_.]+)\s*\}\}/gi)].map((m) => m[1].toLowerCase()))];

export type ContractBlock = { t: 'h1' | 'h2' | 'p' | 'li'; parts: { text: string; bold: boolean }[] } | { t: 'hr' } | { t: 'blank' };

/**
 * The document format: plain text with "# " / "## " headings, "- " list items, "---" rules and **bold**. Turned into
 * blocks the pages render as text — never as HTML — so a template cannot inject markup or scripts.
 */
export function contractBlocks(body: string): ContractBlock[] {
  const out: ContractBlock[] = [];
  const parts = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((x) => (x.startsWith('**') && x.endsWith('**') && x.length > 4 ? { text: x.slice(2, -2), bold: true } : { text: x, bold: false }));
  for (const raw of (body ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) { if (out.length && out[out.length - 1].t !== 'blank') out.push({ t: 'blank' }); continue; }
    if (/^---+$/.test(line.trim())) out.push({ t: 'hr' });
    else if (line.startsWith('## ')) out.push({ t: 'h2', parts: parts(line.slice(3)) });
    else if (line.startsWith('# ')) out.push({ t: 'h1', parts: parts(line.slice(2)) });
    else if (/^\s*[-*] /.test(line)) out.push({ t: 'li', parts: parts(line.replace(/^\s*[-*] /, '')) });
    else out.push({ t: 'p', parts: parts(line) });
  }
  return out;
}

/** Who may sign now: everyone still pending (any order), or only the first pending signer (in order). */
export function signersDue<T extends { position: number; status: string }>(signers: T[], sequential: boolean): T[] {
  const pending = [...signers].sort((a, b) => a.position - b.position).filter((s) => s.status !== 'signed');
  if (pending.some((s) => s.status === 'declined')) return [];
  return sequential ? pending.slice(0, 1) : pending;
}

/** A drawn signature: a PNG data URL of sensible size. */
export function validSignatureImage(dataUrl: string) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return false;
  const b64 = dataUrl.slice(22);
  return /^[A-Za-z0-9+/]+=*$/.test(b64) && b64.length > 200 && b64.length < 300_000;
}

const SERVICE = [
  '# Service Agreement',
  '',
  '**Agreement no.:** {{contract.number}}  ·  **Date:** {{today}}',
  '',
  'This agreement is between **{{org.legal_name}}** ({{org.address}}, GSTIN {{org.gstin}}) ("the Company") and **{{customer.name}}** ({{customer.address}}) ("the Client").',
  '',
  '## 1. Services',
  'The Company will provide the services described in quote {{quote.number}}:',
  '{{quote.items}}',
  '',
  '## 2. Fees and payment',
  'The total fee is ₹{{quote.total}} including GST, payable as per the invoice terms.',
  '',
  '## 3. Timelines',
  'The Company will start work after the advance payment is received and keep the Client informed of progress.',
  '',
  '## 4. Confidentiality',
  'Both parties will keep each other’s information confidential.',
  '',
  '## 5. Governing law',
  'This agreement is governed by the laws of India.',
  '',
  '---',
  'Signed electronically by the parties below.',
].join('\n');

const OFFER = [
  '# Offer of Employment',
  '',
  'Date: {{today}}',
  '',
  'Dear **{{customer.name}}**,',
  '',
  'We are pleased to offer you a position with **{{org.legal_name}}**. Your joining date, role and compensation are as discussed and will be confirmed in your appointment letter.',
  '',
  'Please sign below to accept this offer.',
  '',
  'Regards,',
  '{{lead.owner}}',
  '{{org.name}}',
].join('\n');

const QUOTE = [
  '# Acceptance of Quote {{quote.number}}',
  '',
  'I, **{{customer.name}}**, accept quote {{quote.number}} from **{{org.name}}** for:',
  '{{quote.items}}',
  '',
  'Total: **₹{{quote.total}}** (valid until {{quote.valid_until}}).',
  '',
  'Date: {{today}}',
].join('\n');

/** Ready-made templates offered when a business line has none. */
export const STARTER_CONTRACTS: { key: string; name: string; kind: ContractKind; body: string }[] = [
  { key: 'service', name: 'Service agreement', kind: 'agreement', body: SERVICE },
  { key: 'offer', name: 'Offer letter', kind: 'offer_letter', body: OFFER },
  { key: 'quote', name: 'Quote acceptance', kind: 'quote', body: QUOTE },
];
