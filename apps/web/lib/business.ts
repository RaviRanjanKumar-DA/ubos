import type { BusinessDocType, BusinessProfileInput, BusinessStep, DueDate, Repeat, StepState } from '@ubos/shared';
import { api, apiUpload } from '@/lib/api';
import { language } from '@/lib/i18n';

export interface Overview {
  profile: BusinessProfileInput | null;
  steps: (BusinessStep & { state: StepState; note: string | null })[];
  progress: { done: number; total: number; pct: number } | null;
}
export interface Paper { id: string; docType: BusinessDocType; title: string; numberLast4: string | null; fileName: string; sizeBytes: number; expiresOn: string | null; daysLeft: number | null }
export interface DateRow extends DueDate { daysLeft: number; done: { on: string; reference: string | null } | null }
export interface DatesView { today: string; dates: DateRow[]; own: { id: string; title: string; firstOn: string; repeat: Repeat }[] }

/** The papers belong to the whole organization, so these calls never carry a business line. */
export const biz = <T,>(path: string, method = 'GET', body?: unknown) => api<T>(`/api/v1/business${path}`, { method, body, noWorkspace: true });

const raw = (f: File) => new Blob([f], { type: 'application/octet-stream' });
export const uploadPaper = (f: File, docType: string, title: string) =>
  apiUpload<{ id: string }>(`/api/v1/business/documents?${new URLSearchParams({ docType, title, fileName: f.name })}`, raw(f));
export const replacePaper = (id: string, f: File) => apiUpload(`/api/v1/business/documents/${id}/file?${new URLSearchParams({ fileName: f.name })}`, raw(f));

export async function openPaper(p: Paper) {
  const url = URL.createObjectURL(await biz<Blob>(`/documents/${p.id}/file`));
  const a = document.createElement('a');
  a.href = url; a.download = p.fileName; a.click();
  URL.revokeObjectURL(url);
}

/** "20 Jan 2027" from "2027-01-20", in the screen language. */
export const dayText = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(language() === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });

export const EMPTY_PROFILE: BusinessProfileInput = {
  entity: 'proprietorship', stateCode: '', supply: 'services', turnoverLakh: 0, employees: 0, interstate: false, marketplace: false, food: false,
  importExport: false, premises: false, gstScheme: 'none', deductsTds: false, taxAudit: false, startedOn: null,
};
