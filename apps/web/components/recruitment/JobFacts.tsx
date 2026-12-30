import { JOB_PLACES, JOB_TYPES, jobPay, jobYears, type PublicJob } from '@ubos/shared';

/** The short facts of a public job, on the list and on its own page. */
export function JobFacts({ job: j }: { job: Omit<PublicJob, 'description' | 'questions'> }) {
  const years = jobYears(j.yearsMin, j.yearsMax);
  const facts = [j.city, JOB_PLACES[j.place], JOB_TYPES[j.employmentType], jobPay(j), years && `${years} experience`, j.openings > 1 && `${j.openings} openings`].filter(Boolean);
  return <ul className="m-0 flex list-none flex-wrap gap-2 p-0 text-sm">{facts.map((f) => <li key={String(f)} className="rounded-full bg-secondary px-3 py-1">{f}</li>)}</ul>;
}
