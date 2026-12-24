import type { Metadata } from 'next';
import { PLAIN } from '@/lib/customer-site';

export const metadata: Metadata = { ...PLAIN, title: { absolute: 'Page not found' }, description: null, openGraph: null, twitter: null, robots: { index: false }, icons: { icon: 'data:,' } };

/** On a customer's domain: a plain page without UBOS links. */
export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-white p-6 text-center text-neutral-900">
      <h1 className="m-0 text-2xl">Page not found</h1>
      <p className="m-0">This page does not exist or is not published yet.</p>
      <a href="/" className="text-inherit">Go to the first page</a>
    </main>
  );
}
