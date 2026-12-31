'use client';

import { useEffect } from 'react';
import { movedTarget } from '@ubos/shared';
import { session } from '@/lib/api';
import { ADDRESSES } from '@/lib/addresses';

/** Old app links on the website land here (middleware.ts) and go on to the app's address with the chosen organization. */
export default function Moved() {
  useEffect(() => {
    window.location.replace(movedTarget(new URLSearchParams(window.location.search).get('to'), session.get(), session.lastOrg(), ADDRESSES));
  }, []);
  return <p className="p-6 text-muted-foreground">Opening UBOS… <a href={`${ADDRESSES.app}/login`}>Open it yourself</a></p>;
}
