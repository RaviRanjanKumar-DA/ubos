import type { PublicJob } from '@ubos/shared';
import { PUBLIC_API } from './public-api';

export type JobsPage = { organization: string; about: string | null; jobs: Omit<PublicJob, 'description' | 'questions'>[] };
export type JobPage = { organization: string; keepMonths: number; job: PublicJob };

/** Read by the server that draws the page; kept for a minute, so many visitors are one question to the API. */
async function read<T>(path: string): Promise<T | null> {
  const r = await fetch(`${PUBLIC_API}/public/jobs/${path}`, { next: { revalidate: 60 }, signal: AbortSignal.timeout(8000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Jobs answer ${r.status}`);
  return r.json();
}
const part = (s: string) => { try { return encodeURIComponent(decodeURIComponent(s)); } catch { return encodeURIComponent(s); } };
export const readJobs = (org: string) => read<JobsPage>(part(org));
export const readJob = (org: string, slug: string) => read<JobPage>(`${part(org)}/${part(slug)}`);
