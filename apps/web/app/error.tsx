'use client';

import { ErrorScreen } from '@/components/ErrorScreen';

/** Catches a crash in any page (and the app shell) so the user sees a way out instead of a blank screen. */
export default function Error(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorScreen {...props} />;
}
