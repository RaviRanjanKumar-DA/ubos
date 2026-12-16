'use client';

import './globals.css';
import { ErrorScreen } from '@/components/ErrorScreen';

/** Last resort when the root layout itself fails: it replaces the whole document, so it brings its own html and body. */
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <ErrorScreen {...props} />
      </body>
    </html>
  );
}
