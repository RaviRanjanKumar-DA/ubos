import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { jobPosting } from '@ubos/shared';
import { JsonLd } from '@/components/JsonLd';
import { ApplyForm } from '@/components/recruitment/ApplyForm';
import { JobFacts } from '@/components/recruitment/JobFacts';
import { readJob } from '@/lib/public-jobs';
import { clip, TENANT_PUBLIC } from '@/lib/seo';
import { pagesUrl } from '@/lib/addresses';

type Props = { params: Promise<{ org: string; slug: string }> };
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { org, slug } = await params, d = await readJob(org, slug);
  if (!d) return {};
  const title = `${d.job.title} at ${d.organization}`, description = clip(d.job.description.replace(/\s+/g, ' ')), url = pagesUrl(`/jobs/${org}/${slug}`);
  return { ...TENANT_PUBLIC, title: { absolute: title }, description, alternates: { canonical: url }, openGraph: { type: 'website', siteName: d.organization, title, description, url } };
}

/** One open job with the form to apply. Google for Jobs reads the structured data; a closed job is simply gone. */
export default async function PublicJobPage({ params }: Props) {
  const { org, slug } = await params, d = await readJob(org, slug);
  if (!d) notFound();
  const { job: j } = d, data = jobPosting(j, d.organization, pagesUrl(`/jobs/${org}/${slug}`));
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      {data && <JsonLd data={data} />}
      <p className="mt-0"><Link href={`/jobs/${encodeURIComponent(org)}`}>All jobs at {d.organization}</Link></p>
      <h1 className="mb-3 mt-0">{j.title}</h1>
      <JobFacts job={j} />
      <p className="mt-6 whitespace-pre-line break-words">{j.description}</p>
      {!!j.skills.length && <p><b>Skills:</b> {j.skills.join(', ')}</p>}
      {j.closesOn && <p className="text-muted-foreground">Apply until {new Date(`${j.closesOn}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })}</p>}
      <ApplyForm org={org} slug={slug} organization={d.organization} keepMonths={d.keepMonths} questions={j.questions} />
    </main>
  );
}
