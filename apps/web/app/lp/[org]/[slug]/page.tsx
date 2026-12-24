'use client';

import { useParams } from 'next/navigation';
import { LandingView } from '@/components/marketing/LandingView';

export default function LandingPage() {
  const { org, slug } = useParams<{ org: string; slug: string }>();
  return <LandingView org={org} slug={slug} />;
}
