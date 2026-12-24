// Registrations ordered inside UBOS and done by a partner (8.7). A firm may pay UBOS a commission. Members of the
// professional institutes (CA, CS, CMA) may not share fees with non-members, so their commission is always zero and
// UBOS earns only its own service charge from the customer.

export const SETUP_PARTNER_KINDS = {
  firm: 'Registration company', ca: 'Chartered Accountant (CA)', cs: 'Company Secretary (CS)', cma: 'Cost Accountant (CMA)',
} as const;
export type SetupPartnerKind = keyof typeof SETUP_PARTNER_KINDS;
export const mayPayCommission = (kind: string) => kind === 'firm';
/** Before an order the customer sees what kind of partner does the work; a professional is never advertised by name. */
export const partnerShownBefore = (kind: string, name: string) => (kind === 'firm' ? name : null);

export const SETUP_PARTNER = { codeMinutes: 10, maxAttempts: 5, sessionDays: 14, maxCommissionPct: 50, papersDaysAfterDone: 30 } as const;

/** What can be sold: the paid steps of Start a business, and regular filing. Udyam is free, so it is not here. */
export const SERVICE_KEYS = {
  incorporation: 'Company or LLP incorporation', llp_agreement: 'LLP agreement', partnership_deed: 'Partnership deed', pan: 'PAN', gst: 'GST registration', tan: 'TAN',
  shop_act: 'Shops and Establishments registration', trade_licence: 'Trade licence', fssai: 'FSSAI (food)', iec: 'Import Export Code', epf: 'Provident Fund (EPFO)', esi: 'ESI',
  professional_tax: 'Professional tax', trademark: 'Trademark', startup_india: 'Startup India', commencement: 'Declaration of commencement (INC-20A)', first_auditor: 'First auditor form',
  other: 'Other work (returns, filings)',
} as const;
export type ServiceKey = keyof typeof SERVICE_KEYS;

export const SERVICE_STATUS = {
  awaiting_payment: 'Waiting for your payment', new: 'Sent to the partner', working: 'Work is going on', needs_papers: 'Partner needs something from you',
  done: 'Done', declined: 'Partner could not take it', cancelled: 'Cancelled',
} as const;
export type ServiceStatus = keyof typeof SERVICE_STATUS;
export const SERVICE_TONE: Record<ServiceStatus, 'ok' | 'warn' | 'bad' | 'grey'> = { awaiting_payment: 'warn', new: 'grey', working: 'grey', needs_papers: 'warn', done: 'ok', declined: 'bad', cancelled: 'grey' };

const PARTNER_MOVES: Partial<Record<ServiceStatus, ServiceStatus[]>> = { new: ['working', 'declined'], working: ['needs_papers', 'done'], needs_papers: ['working', 'done'] };
export const partnerMoves = (from: string): ServiceStatus[] => PARTNER_MOVES[from as ServiceStatus] ?? [];
export const serviceOpen = (s: string) => s === 'new' || s === 'working' || s === 'needs_papers';
/** The customer may call it off until the partner starts; after that the partner or UBOS has to. */
export const customerMayCancel = (s: string) => s === 'awaiting_payment' || s === 'new';

/** Papers and contact details open when the partner takes the work, and close 30 days after it is done. */
export function partnerSeesDetails(status: string, doneAt: Date | null, now = new Date()): boolean {
  if (status === 'working' || status === 'needs_papers') return true;
  return status === 'done' && !!doneAt && now.getTime() - doneAt.getTime() < SETUP_PARTNER.papersDaysAfterDone * 86_400_000;
}

/** What the customer pays to whom, and what the partner owes UBOS. All amounts in paise. */
export function serviceAmounts(o: { feePaise: number; chargePaise: number; kind: string; commissionPct: number }, gstPct: number) {
  const gstPaise = Math.round((o.chargePaise * gstPct) / 100);
  return {
    feePaise: o.feePaise, chargePaise: o.chargePaise, gstPaise, payUbosPaise: o.chargePaise + gstPaise,
    commissionPaise: mayPayCommission(o.kind) ? Math.round((o.feePaise * o.commissionPct) / 100) : 0,
  };
}
