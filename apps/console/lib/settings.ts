import { ApiError } from '@ubos/ui/api';

export interface Settings {
  sellerName: string | null; sellerTradeName: string | null; sellerGstin: string | null; sellerStateCode: string | null; sellerAddress: string | null; sellerEmail: string | null;
  sellerPhone: string | null; sellerWebsite: string | null; sellerPan: string | null; sellerCin: string | null; invoicePrefix: string;
  bankName: string | null; bankAccountName: string | null; bankAccountNumber: string | null; bankIfsc: string | null; upiId: string | null; invoiceTerms: string | null;
  ownerDigestEnabled: boolean; ownerDigestDays: number;
}
export type Msg = { kind: 'error' | 'notice'; text: string } | null;

export const COMPANY_FIELDS = ['sellerName', 'sellerTradeName', 'sellerGstin', 'sellerStateCode', 'sellerAddress', 'sellerEmail', 'sellerPhone', 'sellerWebsite', 'sellerPan', 'sellerCin'] as const;
export const INVOICE_FIELDS = ['invoicePrefix', 'bankName', 'bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId', 'invoiceTerms'] as const;
export type SellerField = (typeof COMPANY_FIELDS)[number] | (typeof INVOICE_FIELDS)[number];
export type SellerForm<K extends SellerField> = Record<K, string>;

export const pickForm = <K extends SellerField>(s: Settings, keys: readonly K[]) => Object.fromEntries(keys.map((k) => [k, s[k] ?? ''])) as SellerForm<K>;
/** The API saves the seller details as one record, so each tab sends its own fields over the saved ones. */
export const sellerBody = (s: Settings, changed: Partial<Record<SellerField, string>>) => ({ ...pickForm(s, [...COMPANY_FIELDS, ...INVOICE_FIELDS]), ...changed });

/** Without these an invoice cannot be printed properly. */
export const companyReady = (s: Settings) => !!(s.sellerName && s.sellerStateCode && s.sellerAddress);
export const bankReady = (s: Settings) => !!(s.bankAccountNumber || s.upiId);

export const errText = (x: unknown) => {
  const fe = x instanceof ApiError ? (x.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors : undefined;
  return fe ? Object.values(fe).map((v) => v[0]).join(' · ') : x instanceof ApiError ? x.message : 'Failed';
};
