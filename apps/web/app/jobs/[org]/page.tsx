import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JobFacts } from '@/components/recruitment/JobFacts';
import { readJobs } from '@/lib/public-jobs';
import { absUrl, clip, TENANT_PUBLIC } from '@/lib/seo';

type Props = { params: Promise<{ org: string }> };
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { org } = await params, d = await readJobs(org);
  return d ? { ...TENANT_PUBLIC, title: { absolute: `Jobs at ${d.organization}` }, description: clip(d.about || `Open jobs at ${d.organization}. Apply online in two minutes.`), alternates: { canonical: absUrl(`/jobs/${org}`) } } : {};
}

/** The open jobs of one business (8.28). */
export default async function JobsPage({ params }: Props) {
  const { org } = await params, d = await readJobs(org);
  if (!d) notFound();
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="mt-0">Jobs at {d.organization}</h1>
      {d.about && <p className="whitespace-pre-line break-words text-muted-foreground">{d.about}</p>}
      {!d.jobs.length && <p>There is no open job right now. Please look again later.</p>}
      <div className="mt-6 flex flex-col gap-4">
        {d.jobs.map((j) => (
          <article key={j.slug} className="card">
            <h2 className="m-0 mb-3 text-lg"><Link href={`/jobs/${encodeURIComponent(org)}/${j.slug}`}>{j.title}</Link></h2>
            <JobFacts job={j} />
          </article>
        ))}
      </div>
    </main>
  );
}
