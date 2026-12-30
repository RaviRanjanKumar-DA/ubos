import type { CandidateStage, InterviewMode, JobPlace, JobQuestion, JobType } from '@ubos/shared';
import { api, apiUpload } from './api';
import { saveBlob } from './services';

/** Hiring (8.28): the API path and what comes back. */
export const RECRUIT_API = '/api/v1/recruitment';
export const recruit = <T = { ok: boolean }>(path: string, method = 'POST', body?: unknown) => api<T>(RECRUIT_API + path, { method, noWorkspace: true, ...(method === 'GET' || method === 'DELETE' ? {} : { body: body ?? {} }) });
type Tone = 'brand' | 'ok' | 'warn' | 'bad' | 'grey';
export const STAGE_TONE: Record<CandidateStage, Tone> = { applied: 'brand', shortlisted: 'brand', interview: 'warn', offer: 'warn', hired: 'ok', rejected: 'grey', withdrawn: 'grey' };
export const JOB_STATUS: Record<string, [string, Tone]> = { draft: ['Draft', 'grey'], open: ['Online now', 'ok'], closed: ['Closed', 'grey'] };
export const INTERVIEW_STATUS: Record<string, [string, Tone]> = { planned: ['Planned', 'warn'], done: ['Held', 'ok'], no_show: ['Did not come', 'bad'], cancelled: ['Cancelled', 'grey'] };
export const OFFER_STATUS: Record<string, [string, Tone]> = { draft: ['Not sent yet', 'grey'], sent: ['Waiting for the answer', 'warn'], accepted: ['Accepted', 'ok'], declined: ['Declined', 'bad'], withdrawn: ['Withdrawn', 'grey'] };
export const ADVICE: Record<string, string> = { yes: 'Hire', unsure: 'Not sure', no: 'Do not hire' };

export interface JobRow { id: string; slug: string; title: string; status: string; city: string | null; place: JobPlace; employmentType: JobType; openings: number; closesOn: string | null; url: string; late: boolean; counts: Partial<Record<CandidateStage, number>> }
export interface RecruitSetting { about: string | null; keepMonths: number; offerText: string | null }
export interface RecruitHome { jobs: JobRow[]; url: string; setting: RecruitSetting; readyOffer: string; people: { id: string; name: string }[]; departments: { id: string; name: string }[]; waitingOffers: number; aiOn: boolean; canHire: boolean }
export interface Job { id: string; slug: string; url: string; title: string; description: string; departmentId: string | null; employmentType: JobType; place: JobPlace; city: string | null; openings: number; yearsMin: number | null; yearsMax: number | null; skills: string[]; payMinPaise: number | null; payMaxPaise: number | null; payPer: 'month' | 'year'; showPay: boolean; closesOn: string | null; questions: JobQuestion[]; status: string }
export interface CandidateRow { id: string; name: string; city: string | null; years: number | null; stage: CandidateStage; createdAt: string; source: string; resume: boolean; next: string | null; rating: number | null; offer: string | null }
export interface Candidate { id: string; name: string; mobile: string; email: string | null; city: string | null; years: number | null; payNow: string | null; payWanted: string | null; noticeDays: number | null; message: string | null; answers: { label: string; value: string }[]; source: string; stage: CandidateStage; reason: string | null; resumeName: string | null; employeeId: string | null; createdAt: string; job: { id: string; title: string; employmentType: JobType; place: JobPlace; city: string | null } }
export interface Interview { id: string; startsAt: string; minutes: number; mode: InterviewMode; place: string | null; interviewerIds: string[]; status: string; feedback: { userId: string; rating: number; advice: string; text: string | null }[] }
export interface Offer { id: string; designation: string; ctcPaise: number; joiningOn: string; validUntil: string; letter: string; status: string; sentAt: string | null; viewedAt: string | null; answeredAt: string | null; acceptedName: string | null; declineReason: string | null }
export interface CandidateView { candidate: Candidate; notes: { id: string; kind: string; text: string; userId: string | null; createdAt: string }[]; interviews: Interview[]; offers: Offer[]; others: { id: string; stage: CandidateStage; createdAt: string; job: { title: string } }[]; names: Record<string, string> }
export type Say = (m: { kind: 'notice' | 'error'; text: string }) => void;

/** "15000" typed in rupees; empty stays empty. */
export const toPaise = (v: string) => (v.trim() ? Math.round(Number(v.replace(/,/g, '')) * 100) : null);
export const fromPaise = (p: number | null) => (p == null ? '' : String(p / 100));
export const uploadResume = (candidateId: string, f: File) => apiUpload(`${RECRUIT_API}/candidates/${candidateId}/resume?${new URLSearchParams({ name: f.name })}`, new Blob([f], { type: 'application/octet-stream' }));
export const openResume = async (path: string, name: string) => saveBlob(await api<Blob>(`${RECRUIT_API}${path}/resume`, { noWorkspace: true }), name);
