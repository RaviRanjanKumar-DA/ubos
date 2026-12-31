import type { Prisma, Tx } from '@ubos/database';
import { CANDIDATE_STAGES, RECRUIT, resumeType, type CandidateStage } from '@ubos/shared';
import { randomToken } from '../../auth/crypto';
import { auth, tenantId } from '../../common/context';
import { storage } from '../../common/storage';
import { BadRequestException, NotFoundException } from '../../http/exceptions';
import { appBase, pagesBase } from '../../common/addresses';

export const MANAGE = 'hr.recruit.manage';
export type Candidate = Prisma.JobCandidateGetPayload<{ include: { job: true } }>;

export const jobsUrl = (org: string, slug?: string) => `${pagesBase()}/jobs/${encodeURIComponent(org)}${slug ? `/${slug}` : ''}`;
export const offerUrl = (org: string, token: string) => `${appBase()}/offer/${encodeURIComponent(org)}/${token}`;
export const istWhen = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const dayWords = (d: string) => new Date(`${d}T12:00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric' });

export async function candidate(tx: Tx, id: string): Promise<Candidate> {
  const c = /^[0-9a-f-]{36}$/i.test(id) ? await tx.jobCandidate.findUnique({ where: { id }, include: { job: true } }) : null;
  if (!c) throw new NotFoundException({ code: 'CANDIDATE_NOT_FOUND', message: 'Candidate not found' });
  return c;
}
/** A line in the candidate's history, by the person acting or by the candidate. */
export const event = (tx: Tx, candidateId: string, text: string, byCandidate = false) =>
  tx.jobNote.create({ data: { tenantId: tenantId(), candidateId, kind: 'event', text, userId: byCandidate ? null : auth().userId } });

export async function moveTo(tx: Tx, c: Candidate, stage: CandidateStage, extra: Prisma.JobCandidateUncheckedUpdateInput = {}, byCandidate = false) {
  if (c.stage === stage && !Object.keys(extra).length) return;
  await tx.jobCandidate.update({ where: { id: c.id }, data: { stage, ...(c.stage === stage ? {} : { stageAt: new Date() }), ...extra } });
  if (c.stage !== stage) await event(tx, c.id, `Moved to ${CANDIDATE_STAGES[stage]}`, byCandidate);
}

/** Keeps a résumé under a new name; the caller saves `data` and removes `old`. */
export async function keepResume(tenant: string, file: Buffer, name: string) {
  const type = resumeType(file);
  if (!type) throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: 'Choose a PDF, Word file or photo' });
  const key = `${tenant}/recruit/${randomToken(12).replace(/[^A-Za-z0-9]/g, 'x')}`;
  await storage.put(key, file);
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[^\w .()-]/g, '_').trim().slice(0, 100) || 'resume';
  return { resumeKey: key, resumeName: `${base}.${type.ext}`, resumeType: type.mime };
}

/** Takes a person out completely: row, notes, interviews, offers, calendar entries and the file. */
export async function eraseCandidates(tx: Tx, where: Prisma.JobCandidateWhereInput): Promise<string[]> {
  const rows = await tx.jobCandidate.findMany({ where, select: { id: true, resumeKey: true, interviews: { select: { taskIds: true } } }, take: 200 });
  if (!rows.length) return [];
  await tx.task.deleteMany({ where: { id: { in: rows.flatMap((r) => r.interviews.flatMap((i) => i.taskIds)) } } });
  await tx.jobCandidate.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
  return rows.map((r) => r.resumeKey).filter((k): k is string => !!k);
}
export const removeFiles = async (keys: string[]) => { for (const k of keys) await storage.remove(k).catch(() => undefined); };
export const keepMonths = async (tx: Tx) => (await tx.recruitSetting.findUnique({ where: { tenantId: tenantId() }, select: { keepMonths: true } }))?.keepMonths ?? RECRUIT.keepMonths;
