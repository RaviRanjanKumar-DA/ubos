import type { GstIssue, Gstr1, Gstr3b, Heads, ReturnKind, Series } from '@ubos/shared';
import { earlierPeriods, isQuarterEnd, periodRange } from '@ubos/shared';
import { api } from './api';
import { language, t } from './i18n';

/** GST returns (8.21): the API path, what comes back, and the names the page shares. */
export const GST = '/api/v1/gst-returns';
export const gst = <T>(path: string, method = 'GET', body?: unknown) => api<T>(GST + path, { method, ...(body === undefined ? {} : { body }) });

export interface OwnGstin { gstin: string; legalName: string; lines: string[]; complete: boolean; quarterly: boolean; aboveFiveCrore: boolean }
export interface GstStart { gstins: OwnGstin[]; today: string; canFile: boolean }
export interface FiledReturn { id: string; kind: ReturnKind; filedOn: string; arn: string | null; figures: Record<string, number> }
export interface Watch { amend: { id: string; number: string }[]; lateBills: { count: number; taxPaise: number } | null; unpaid180: { count: number; taxPaise: number } | null; expenseGstPaise: number }
export interface GstReport {
  gstin: string; period: string; from: string; to: string; quarterly: boolean; iff: boolean; complete: boolean; over: boolean; dueOn: { gstr1: string; gstr3b: string };
  gstr1: Gstr1; series: Series[]; gstr3b: Gstr3b | null; setOff: { cash: Heads; cashPaise: number; left: Heads } | null; issues: Partial<Record<GstIssue, { id: string; number: string }[]>>;
  watch: Watch; filed: FiledReturn[]; figures: Partial<Record<ReturnKind, Record<string, number>>>;
}
export const RETURN_NAMES: Record<ReturnKind, string> = { gstr1: 'GSTR-1', gstr3b: 'GSTR-3B', iff: 'IFF' };

const month = (day: string, year = true) => new Date(`${day}T12:00:00Z`).toLocaleDateString(language() === 'hi' ? 'hi-IN' : 'en-IN', { month: 'short', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' });
/** The periods to choose from, the newest first. With quarterly returns the two months in between are for the optional IFF. */
export function periodOptions(today: string, quarterly: boolean): [string, string][] {
  return earlierPeriods(today.slice(0, 7), false, 18).flatMap((p): [string, string][] => {
    if (!quarterly) return [[p, month(`${p}-01`)]];
    return isQuarterEnd(p) ? [[p, `${month(periodRange(p, true).from, false)} – ${month(`${p}-01`)}`]] : [[p, t('{month}, only bills to companies (IFF)', { month: month(`${p}-01`) })]];
  });
}
